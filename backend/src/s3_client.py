"""S3 client wrapper for Crucible backend.

Provides typed operations for reading/writing project data to S3,
including project config, policy files, scenario batches, and status files.
"""

import json
from typing import Any

import boto3
import structlog


class S3Client:
    """Wrapper around boto3 S3 client for project-scoped operations."""

    def __init__(self, bucket: str, logger: structlog.stdlib.BoundLogger) -> None:
        self._client = boto3.client("s3")
        self._bucket = bucket
        self._logger = logger

    def read_json(self, key: str) -> dict[str, Any]:
        """Read and parse a JSON object from S3.

        Args:
            key: The S3 object key.

        Returns:
            Parsed JSON as a dictionary.

        Raises:
            Exception: If the object cannot be read or parsed.
        """
        self._logger.debug("Reading JSON from S3", key=key)
        response = self._client.get_object(Bucket=self._bucket, Key=key)
        body = response["Body"].read().decode("utf-8")
        return json.loads(body)

    def write_json(self, key: str, data: dict[str, Any]) -> None:
        """Write a JSON object to S3.

        Args:
            key: The S3 object key.
            data: The dictionary to serialize as JSON.
        """
        self._logger.debug("Writing JSON to S3", key=key)
        body = json.dumps(data, indent=2, ensure_ascii=False)
        self._client.put_object(
            Bucket=self._bucket,
            Key=key,
            Body=body.encode("utf-8"),
            ContentType="application/json",
        )

    def read_text(self, key: str) -> str:
        """Read a text file from S3.

        Args:
            key: The S3 object key.

        Returns:
            The file content as a string.
        """
        self._logger.debug("Reading text from S3", key=key)
        response = self._client.get_object(Bucket=self._bucket, Key=key)
        return response["Body"].read().decode("utf-8")

    def list_objects(self, prefix: str) -> list[str]:
        """List all object keys under a given prefix.

        Args:
            prefix: The S3 prefix to list.

        Returns:
            List of object keys (excluding the prefix itself and .keep files).
        """
        self._logger.debug("Listing S3 objects", prefix=prefix)
        keys: list[str] = []
        paginator = self._client.get_paginator("list_objects_v2")

        for page in paginator.paginate(Bucket=self._bucket, Prefix=prefix):
            for obj in page.get("Contents", []):
                key = obj["Key"]
                # Skip directory markers and .keep files
                if key == prefix or key.endswith("/.keep") or key.endswith(".keep"):
                    continue
                keys.append(key)

        return keys

    def read_project_config(self, project_slug: str) -> dict[str, Any]:
        """Read the project.json configuration file.

        Args:
            project_slug: The project identifier.

        Returns:
            Parsed project configuration dictionary.
        """
        key = f"projects/{project_slug}/project.json"
        return self.read_json(key)

    def write_project_config(self, project_slug: str, config: dict[str, Any]) -> None:
        """Write the project.json configuration file.

        Args:
            project_slug: The project identifier.
            config: The project configuration dictionary.
        """
        key = f"projects/{project_slug}/project.json"
        self.write_json(key, config)

    def read_policy_files(self, project_slug: str) -> list[tuple[str, str]]:
        """Read all policy files from a project's policies folder.

        Args:
            project_slug: The project identifier.

        Returns:
            List of (filename, content) tuples for each policy file.
        """
        prefix = f"projects/{project_slug}/policies/"
        keys = self.list_objects(prefix)

        policies: list[tuple[str, str]] = []
        for key in keys:
            filename = key.rsplit("/", 1)[-1]
            content = self.read_text(key)
            policies.append((filename, content))
            self._logger.debug("Read policy file", filename=filename)

        return policies

    def write_scenario_batch(
        self, project_slug: str, batch_id: str, data: dict[str, Any]
    ) -> None:
        """Write a scenario batch file to S3.

        Args:
            project_slug: The project identifier.
            batch_id: The batch identifier.
            data: The scenario batch data to write.
        """
        key = f"projects/{project_slug}/scenario-batches/{batch_id}.json"
        self.write_json(key, data)
        self._logger.info("Wrote scenario batch to S3", key=key)
