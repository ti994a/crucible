import {
  ListObjectsV2Command,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectsCommand,
  type ObjectIdentifier,
} from "@aws-sdk/client-s3";
import { getS3Client } from "./aws-clients";
import type { ProjectConfig } from "../types/project";

const bucket = import.meta.env.VITE_S3_BUCKET;

/**
 * Generates a URL-safe slug from a project name.
 * Converts to lowercase, replaces spaces/special chars with dashes,
 * collapses multiple dashes, and trims leading/trailing dashes.
 */
export function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Lists all existing project slugs by scanning the projects/ prefix with delimiter.
 */
export async function listProjectSlugs(): Promise<string[]> {
  const s3 = getS3Client();
  const command = new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: "projects/",
    Delimiter: "/",
  });

  const response = await s3.send(command);
  const prefixes = response.CommonPrefixes ?? [];

  return prefixes
    .map((cp) => {
      const prefix = cp.Prefix ?? "";
      // "projects/my-slug/" → "my-slug"
      const parts = prefix.replace(/\/$/, "").split("/");
      return parts[parts.length - 1] ?? "";
    })
    .filter(Boolean);
}

/**
 * Checks whether a given slug already exists among projects.
 */
export async function isSlugUnique(slug: string): Promise<boolean> {
  const existingSlugs = await listProjectSlugs();
  return !existingSlugs.includes(slug);
}

/**
 * Reads and parses a project.json file from S3.
 */
export async function getProjectConfig(
  slug: string
): Promise<ProjectConfig | null> {
  const s3 = getS3Client();
  try {
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: `projects/${slug}/project.json`,
    });
    const response = await s3.send(command);
    const body = await response.Body?.transformToString();
    if (!body) return null;
    return JSON.parse(body) as ProjectConfig;
  } catch {
    return null;
  }
}

/**
 * Lists all projects by reading each project.json for display metadata.
 */
export async function listProjects(): Promise<ProjectConfig[]> {
  const slugs = await listProjectSlugs();
  const projects: ProjectConfig[] = [];

  for (const slug of slugs) {
    const config = await getProjectConfig(slug);
    if (config) {
      projects.push(config);
    }
  }

  return projects;
}

/**
 * Creates a new project: writes project.json and .keep files for subfolders.
 * Throws if the slug already exists.
 */
export async function createProject(
  name: string,
  description: string
): Promise<ProjectConfig> {
  const slug = generateSlug(name);

  if (!slug) {
    throw new Error("Invalid project name: unable to generate a valid slug.");
  }

  const unique = await isSlugUnique(slug);
  if (!unique) {
    throw new Error(
      `Project slug "${slug}" already exists. Choose a different name.`
    );
  }

  const config: ProjectConfig = {
    name,
    slug,
    description,
    createdAt: new Date().toISOString(),
    generationPrompt: "",
    judgmentPrompt: "",
    modelConfig: {
      generationLlm: { modelId: "", params: {} },
      judgmentLlms: [],
    },
    batchConfigs: {},
  };

  const s3 = getS3Client();
  const prefix = `projects/${slug}`;

  // Write project.json
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: `${prefix}/project.json`,
      Body: JSON.stringify(config, null, 2),
      ContentType: "application/json",
    })
  );

  // Create .keep files for subfolders
  const subfolders = ["policies", "scenario-batches", "judged-scenarios"];
  for (const folder of subfolders) {
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `${prefix}/${folder}/.keep`,
        Body: "",
        ContentType: "application/octet-stream",
      })
    );
  }

  return config;
}

/**
 * Deletes a project by recursively removing all objects under its prefix.
 */
export async function deleteProject(slug: string): Promise<void> {
  const s3 = getS3Client();
  const prefix = `projects/${slug}/`;

  // List all objects under the project prefix
  let continuationToken: string | undefined;
  const objectsToDelete: ObjectIdentifier[] = [];

  do {
    const listCommand = new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: continuationToken,
    });

    const response = await s3.send(listCommand);

    if (response.Contents) {
      for (const obj of response.Contents) {
        if (obj.Key) {
          objectsToDelete.push({ Key: obj.Key });
        }
      }
    }

    continuationToken = response.IsTruncated
      ? response.NextContinuationToken
      : undefined;
  } while (continuationToken);

  // Delete in batches of 1000 (S3 API limit)
  const batchSize = 1000;
  for (let i = 0; i < objectsToDelete.length; i += batchSize) {
    const batch = objectsToDelete.slice(i, i + batchSize);
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: batch },
      })
    );
  }
}
