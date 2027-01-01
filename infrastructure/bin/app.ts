#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { MedVerifyStack } from '../lib/med-verify-stack';

const app = new cdk.App();

// Get environment configuration
// Default fallback remains 'us-east-1' so the existing staging stack is not accidentally broken.
// For India data residency (DPDP Act, 2023 / DPDP Rules, 2025), deploy to Mumbai (ap-south-1):
//   npx cdk deploy -c env=prod -c region=ap-south-1
//   (or set CDK_DEFAULT_REGION=ap-south-1)
const envName = (app.node.tryGetContext('env') as string | undefined) || 'prod';
const account = process.env.CDK_DEFAULT_ACCOUNT || (app.node.tryGetContext('account') as string | undefined);
const contextRegion = app.node.tryGetContext('region') as string | undefined;
const region = contextRegion?.trim() || process.env.CDK_DEFAULT_REGION || 'us-east-1';

const env: cdk.Environment = {
  ...(account ? { account } : {}),
  region,
};

// Stack naming
const stackName = `MedVerify-${envName}`;

new MedVerifyStack(app, stackName, {
  env,
  envName,
  description: `Med-Verify Clinical Fact-Checking Platform - ${envName.toUpperCase()} Environment`,
  tags: {
    Project: 'MedVerify',
    Environment: envName,
    ManagedBy: 'CDK',
    Owner: 'Aditya',
  },
});

app.synth();
