#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { MedVerifyStack } from '../lib/med-verify-stack';

const app = new cdk.App();

// Get environment configuration
const envName = (app.node.tryGetContext('env') as string | undefined) || 'prod';
const account = process.env.CDK_DEFAULT_ACCOUNT || (app.node.tryGetContext('account') as string | undefined);
const region = process.env.CDK_DEFAULT_REGION || (app.node.tryGetContext('region') as string | undefined) || 'us-east-1';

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
