import { fromCognitoIdentityPool } from "@aws-sdk/credential-provider-cognito-identity";
import type { AwsCredentialIdentityProvider } from "@aws-sdk/types";

/**
 * Returns a credential provider that fetches temporary AWS credentials
 * from the Cognito Identity Pool. These credentials are scoped to the
 * authenticated IAM role configured in the Identity Pool.
 *
 * The provider handles automatic refresh when credentials expire.
 * If env vars are not configured, returns a provider that throws a
 * descriptive error on use (rather than crashing at import time).
 */
export function getCognitoCredentials(): AwsCredentialIdentityProvider {
  const region = import.meta.env.VITE_AWS_REGION;
  const identityPoolId = import.meta.env.VITE_COGNITO_IDENTITY_POOL_ID;

  if (!region || !identityPoolId) {
    // Return a provider that fails lazily (when actually called)
    // rather than crashing the entire app at startup
    return async () => {
      throw new Error(
        "AWS credentials not configured. Set VITE_AWS_REGION and VITE_COGNITO_IDENTITY_POOL_ID in your .env file."
      );
    };
  }

  return fromCognitoIdentityPool({
    clientConfig: { region },
    identityPoolId,
  });
}
