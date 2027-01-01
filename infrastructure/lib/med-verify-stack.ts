import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as ecs_patterns from 'aws-cdk-lib/aws-ecs-patterns';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as certificatemanager from 'aws-cdk-lib/aws-certificatemanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

interface MedVerifyStackProps extends cdk.StackProps {
  envName: string;
}

function toPascalCase(snake: string): string {
  return snake
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

// AWS-managed CloudFront origin-facing prefix lists (com.amazonaws.global.cloudfront.origin-facing)
const CLOUDFRONT_ORIGIN_FACING_PREFIX_LISTS: Record<string, string> = {
  'us-east-1': 'pl-3b927c52',
  'ap-south-1': 'pl-9aa247f3',
};

export class MedVerifyStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: MedVerifyStackProps) {
    super(scope, id, props);

    const { envName } = props;
    const isProd = envName === 'prod';
    const certificateArn = this.node.tryGetContext('certificateArn') as string | undefined;
    const domainName = this.node.tryGetContext('domainName') as string | undefined;
    const enableCloudFront = String(this.node.tryGetContext('enableCloudFront') ?? 'true') !== 'false';
    const adminEmails = (this.node.tryGetContext('adminEmails') as string | undefined) || '';
    const cloudFrontPrefixListId =
      (this.node.tryGetContext('cloudFrontPrefixListId') as string | undefined) ||
      CLOUDFRONT_ORIGIN_FACING_PREFIX_LISTS[this.region];
    const lockAlbToCloudFront = enableCloudFront && Boolean(cloudFrontPrefixListId);
    const enableOriginVerify = String(this.node.tryGetContext('enableOriginVerify') ?? 'false') === 'true';
    const originVerifyHeader = this.node.tryGetContext('originVerifyHeader') as string | undefined;
    const enableRedis = String(this.node.tryGetContext('enableRedis') ?? 'false') === 'true';
    const redisSecretName =
      (this.node.tryGetContext('redisSecretName') as string | undefined) ||
      `med-verify/${envName}/redis_url`;

    if (enableCloudFront && !cloudFrontPrefixListId) {
      cdk.Annotations.of(this).addWarning(
        `No CloudFront origin-facing prefix list ID configured for region "${this.region}". ` +
          'ALB listener remains open to 0.0.0.0/0; pass -c cloudFrontPrefixListId=pl-xxxxxxxx to lock ingress.'
      );
    }

    // ==========================================
    // VPC Configuration
    // ==========================================
    const vpc = new ec2.Vpc(this, 'MedVerifyVPC', {
      vpcName: `med-verify-${envName}-vpc`,
      maxAzs: 2,
      natGateways: isProd ? 2 : 1, // Cost optimization for non-prod
      ipAddresses: ec2.IpAddresses.cidr('10.0.0.0/16'),
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'public',
          subnetType: ec2.SubnetType.PUBLIC,
        },
        {
          cidrMask: 24,
          name: 'private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        {
          cidrMask: 28,
          name: 'db',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        },
      ],
      enableDnsHostnames: true,
      enableDnsSupport: true,
    });

    // VPC Flow Logs for security auditing
    const flowLogGroup = new logs.LogGroup(this, 'VPCFlowLogs', {
      logGroupName: `/aws/vpc/med-verify-${envName}-flowlogs`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    vpc.addFlowLog('FlowLog', {
      destination: ec2.FlowLogDestination.toCloudWatchLogs(flowLogGroup),
      trafficType: ec2.FlowLogTrafficType.ALL,
    });

    // ==========================================
    // ECR Repository
    // ==========================================
    const serverRepo = new ecr.Repository(this, 'ServerRepo', {
      repositoryName: `med-verify/server-${envName}`,
      imageScanOnPush: true,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      emptyOnDelete: !isProd,
      lifecycleRules: [
        {
          maxImageCount: 10,
          tagStatus: ecr.TagStatus.ANY,
        },
      ],
    });

    // ==========================================
    // RDS PostgreSQL Database
    // ==========================================
    const dbSecret = new secretsmanager.Secret(this, 'DBCredentials', {
      secretName: `med-verify/${envName}/db-credentials`,
      description: `RDS PostgreSQL credentials for Med-Verify ${envName}`,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: 'medverify' }),
        generateStringKey: 'password',
        excludeCharacters: '"@/\\\'`#%?&:$ ',
        passwordLength: 32,
      },
    });

    const dbInstance = new rds.DatabaseInstance(this, 'Database', {
      instanceIdentifier: `med-verify-${envName}-db`,
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_16_13,
      }),
      instanceType: isProd
        ? ec2.InstanceType.of(ec2.InstanceClass.R6G, ec2.InstanceSize.XLARGE)
        : ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      credentials: rds.Credentials.fromSecret(dbSecret),
      databaseName: 'medverify',
      allocatedStorage: isProd ? 100 : 20,
      maxAllocatedStorage: isProd ? 500 : 50,
      storageType: rds.StorageType.GP3,
      storageEncrypted: true,
      deletionProtection: isProd,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      backupRetention: cdk.Duration.days(isProd ? 30 : 7),
      preferredBackupWindow: '03:00-04:00',
      preferredMaintenanceWindow: 'sun:04:00-sun:05:00',
      enablePerformanceInsights: isProd,
      monitoringInterval: cdk.Duration.seconds(60),
      publiclyAccessible: false,
      parameterGroup: new rds.ParameterGroup(this, 'DBParameterGroup', {
        engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16_13 }),
        parameters: {
          shared_preload_libraries: 'pg_stat_statements',
          'pg_stat_statements.track': 'all',
          log_min_duration_statement: '1000',
          log_statement: 'ddl',
          'rds.force_ssl': '1',
        },
      }),
    });

    // ==========================================
    // Secrets Manager for Application Secrets
    // ==========================================
    const appSecrets = new secretsmanager.Secret(this, 'AppSecrets', {
      secretName: `med-verify/${envName}/app-secrets`,
      description: 'Application JWT secret for Med-Verify',
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: 'JWT_SECRET',
        excludeCharacters: '"@/\\\'`',
        passwordLength: 64,
      },
    });

    const redisUrlSecret = enableRedis
      ? secretsmanager.Secret.fromSecretNameV2(this, 'RedisUrlSecret', redisSecretName)
      : undefined;

    // Plain-string secrets (update via AWS Secrets Manager CLI/Console after initial deploy)
    const plainSecretNames = [
      'GOOGLE_API_KEY',
      'MISTRAL_API_KEY',
      'SMTP_USER',
      'SMTP_PASS',
      'GOOGLE_CLIENT_ID',
      'OLAMAPS_CLIENT_ID',
      'OLAMAPS_CLIENT_SECRET',
      'OLAMAPS_API_KEY',
      'ALLOWED_ORIGINS',
    ] as const;

    const plainSecrets = {} as Record<(typeof plainSecretNames)[number], secretsmanager.Secret>;
    for (const secretName of plainSecretNames) {
      plainSecrets[secretName] = new secretsmanager.Secret(this, `${toPascalCase(secretName)}Secret`, {
        secretName: `med-verify/${envName}/${secretName.toLowerCase()}`,
        description: `${secretName} plain-text secret for Med-Verify ${envName}`,
        removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      });
    }

    // ==========================================
    // ECS Cluster
    // ==========================================
    const cluster = new ecs.Cluster(this, 'Cluster', {
      clusterName: `med-verify-${envName}-cluster`,
      vpc,
      containerInsightsV2: ecs.ContainerInsights.ENABLED,
    });

    // CloudWatch Log Group for ECS
    const ecsLogGroup = new logs.LogGroup(this, 'ECSLogGroup', {
      logGroupName: `/aws/ecs/med-verify-${envName}`,
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ==========================================
    // Application Load Balancer
    // ==========================================
    const alb = new elbv2.ApplicationLoadBalancer(this, 'ALB', {
      vpc,
      internetFacing: true,
      loadBalancerName: `med-verify-${envName}-alb`,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      deletionProtection: isProd,
    });

    // ALB Access Logs
    const albLogBucket = new s3.Bucket(this, 'ALBLogBucket', {
      bucketName: `med-verify-${envName}-alb-logs-${cdk.Aws.ACCOUNT_ID}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
      lifecycleRules: [
        {
          expiration: cdk.Duration.days(90),
        },
      ],
    });

    alb.logAccessLogs(albLogBucket, 'alb-logs');

    // ==========================================
    // Backend Fargate Service
    // ==========================================
    const serverTaskDef = new ecs.FargateTaskDefinition(this, 'ServerTaskDef', {
      family: `med-verify-server-${envName}`,
      cpu: isProd ? 1024 : 512,
      memoryLimitMiB: isProd ? 2048 : 1024,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.ARM64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });

    // Inject credentials via ECS Secrets Manager integration (never plaintext in task env or SSM)
    serverTaskDef.addContainer('Server', {
      image: ecs.ContainerImage.fromEcrRepository(serverRepo, 'latest'),
      containerName: 'server',
      portMappings: [{ containerPort: 5000, protocol: ecs.Protocol.TCP }],
      environment: {
        NODE_ENV: 'production',
        PORT: '5000',
        TRUST_PROXY_HOPS: '2',
        DB_HOST: dbInstance.dbInstanceEndpointAddress,
        DB_PORT: '5432',
        DB_NAME: 'medverify',
        ADMIN_EMAILS: adminEmails,
      },
      command: [
        'sh',
        '-c',
        'export DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@$DB_HOST:$DB_PORT/$DB_NAME?schema=public&sslmode=require" && npx prisma migrate deploy && exec node index.js',
      ],
      secrets: {
        JWT_SECRET: ecs.Secret.fromSecretsManager(appSecrets, 'JWT_SECRET'),
        // Add a 32-byte hex DATA_ENCRYPTION_KEY field to med-verify/<env>/app-secrets before starting tasks on a fresh env
        DATA_ENCRYPTION_KEY: ecs.Secret.fromSecretsManager(appSecrets, 'DATA_ENCRYPTION_KEY'),
        ...(enableOriginVerify
          ? { ORIGIN_VERIFY_SECRET: ecs.Secret.fromSecretsManager(appSecrets, 'ORIGIN_VERIFY_SECRET') }
          : {}),
        ...(redisUrlSecret
          ? { REDIS_URL: ecs.Secret.fromSecretsManager(redisUrlSecret) }
          : {}),
        DB_USER: ecs.Secret.fromSecretsManager(dbSecret, 'username'),
        DB_PASSWORD: ecs.Secret.fromSecretsManager(dbSecret, 'password'),
        GOOGLE_API_KEY: ecs.Secret.fromSecretsManager(plainSecrets.GOOGLE_API_KEY),
        MISTRAL_API_KEY: ecs.Secret.fromSecretsManager(plainSecrets.MISTRAL_API_KEY),
        SMTP_USER: ecs.Secret.fromSecretsManager(plainSecrets.SMTP_USER),
        SMTP_PASS: ecs.Secret.fromSecretsManager(plainSecrets.SMTP_PASS),
        GOOGLE_CLIENT_ID: ecs.Secret.fromSecretsManager(plainSecrets.GOOGLE_CLIENT_ID),
        OLAMAPS_CLIENT_ID: ecs.Secret.fromSecretsManager(plainSecrets.OLAMAPS_CLIENT_ID),
        OLAMAPS_CLIENT_SECRET: ecs.Secret.fromSecretsManager(plainSecrets.OLAMAPS_CLIENT_SECRET),
        OLAMAPS_API_KEY: ecs.Secret.fromSecretsManager(plainSecrets.OLAMAPS_API_KEY),
        ALLOWED_ORIGINS: ecs.Secret.fromSecretsManager(plainSecrets.ALLOWED_ORIGINS),
      },
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: 'server',
        logGroup: ecsLogGroup,
      }),
      healthCheck: {
        command: ['CMD-SHELL', 'curl -f http://localhost:5000/health || exit 1'],
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(10),
        retries: 3,
        startPeriod: cdk.Duration.seconds(60),
      },
    });

    const certificate = certificateArn
      ? certificatemanager.Certificate.fromCertificateArn(this, 'ALBCertificate', certificateArn)
      : undefined;

    const desiredCountCtx = this.node.tryGetContext('desiredCount');
    const desiredCount =
      desiredCountCtx !== undefined ? Number(desiredCountCtx) : (isProd ? 2 : 1);

    const serverService = new ecs_patterns.ApplicationLoadBalancedFargateService(this, 'ServerService', {
      cluster,
      taskDefinition: serverTaskDef,
      serviceName: `med-verify-server-${envName}`,
      loadBalancer: alb,
      desiredCount: Math.max(1, desiredCount),
      minHealthyPercent: 50,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
      openListener: !lockAlbToCloudFront,
      certificate,
      redirectHTTP: Boolean(certificate),
      protocol: certificate ? elbv2.ApplicationProtocol.HTTPS : elbv2.ApplicationProtocol.HTTP,
    });

    if (lockAlbToCloudFront && cloudFrontPrefixListId) {
      const cloudFrontOriginPeer = ec2.Peer.prefixList(cloudFrontPrefixListId);
      alb.connections.allowFrom(
        cloudFrontOriginPeer,
        ec2.Port.tcp(80),
        'Allow CloudFront origin-facing prefix list to reach ALB on HTTP'
      );
      if (certificate) {
        alb.connections.allowFrom(
          cloudFrontOriginPeer,
          ec2.Port.tcp(443),
          'Allow CloudFront origin-facing prefix list to reach ALB on HTTPS'
        );
      }
    }

    if (desiredCount === 0) {
      const cfnService = serverService.service.node.defaultChild as ecs.CfnService;
      cfnService.desiredCount = 0;
    }

    // Restrict RDS ingress strictly to the ECS Fargate service security group
    dbInstance.connections.allowDefaultPortFrom(
      serverService.service,
      'Allow ECS Fargate server tasks to connect to RDS'
    );

    // Configure health check
    serverService.targetGroup.configureHealthCheck({
      path: '/health',
      healthyHttpCodes: '200',
      interval: cdk.Duration.seconds(30),
      timeout: cdk.Duration.seconds(10),
      healthyThresholdCount: 2,
      unhealthyThresholdCount: 3,
    });

    // Auto-scaling (skipped during initial desiredCount=0 bootstrap deploy)
    if (desiredCount > 0) {
      const scaling = serverService.service.autoScaleTaskCount({
        minCapacity: isProd ? 2 : 1,
        maxCapacity: isProd ? 10 : 3,
      });

      scaling.scaleOnCpuUtilization('CpuScaling', {
        targetUtilizationPercent: 70,
        scaleInCooldown: cdk.Duration.minutes(5),
        scaleOutCooldown: cdk.Duration.minutes(2),
      });

      scaling.scaleOnMemoryUtilization('MemoryScaling', {
        targetUtilizationPercent: 80,
        scaleInCooldown: cdk.Duration.minutes(5),
        scaleOutCooldown: cdk.Duration.minutes(2),
      });
    }

    // ==========================================
    // Frontend Hosting (S3 + optional CloudFront with OAC)
    // ==========================================
    const frontendBucket = new s3.Bucket(this, 'FrontendBucket', {
      bucketName: `med-verify-${envName}-frontend-${cdk.Aws.ACCOUNT_ID}`,
      publicReadAccess: !enableCloudFront,
      blockPublicAccess: enableCloudFront
        ? s3.BlockPublicAccess.BLOCK_ALL
        : new s3.BlockPublicAccess({
            blockPublicAcls: true,
            ignorePublicAcls: true,
            blockPublicPolicy: false,
            restrictPublicBuckets: false,
          }),
      ...(enableCloudFront
        ? {}
        : {
            websiteIndexDocument: 'index.html',
            websiteErrorDocument: 'index.html',
          }),
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
      versioned: true,
      lifecycleRules: [
        {
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedOrigins: ['*'],
          allowedHeaders: ['*'],
          maxAge: 3600,
        },
      ],
    });

    let distribution: cloudfront.Distribution | undefined;
    if (enableCloudFront) {
      // CloudFront Function to rewrite extensionless SPA routes to /index.html without affecting /api/*
      const spaRewriteFunction = new cloudfront.Function(this, 'SpaRewriteFunction', {
        functionName: `med-verify-${envName}-spa-rewrite`,
        code: cloudfront.FunctionCode.fromInline(
          [
            'function handler(event) {',
            '  var request = event.request;',
            '  var uri = request.uri;',
            '  if (uri === "/" || !uri.includes(".")) {',
            '    request.uri = "/index.html";',
            '  }',
            '  return request;',
            '}',
          ].join('\n')
        ),
      });

      // Optional defense-in-depth header. Set -c enableOriginVerify=true only after adding
      // ORIGIN_VERIFY_SECRET to med-verify/<env>/app-secrets. Pass -c originVerifyHeader=... only
      // from a CI secret, or omit it to resolve dynamically via CloudFormation Secrets Manager
      // reference (note: secret rotation requires a stack update to refresh CloudFront).
      // Primary secret-free L3/L4 origin lock is the CloudFront prefix-list rule on the ALB SG.
      const albOriginCustomHeaders = enableOriginVerify
        ? {
            'X-Origin-Verify':
              originVerifyHeader ||
              cdk.SecretValue.secretsManager(appSecrets.secretArn, {
                jsonField: 'ORIGIN_VERIFY_SECRET',
              }).unsafeUnwrap(),
          }
        : undefined;

      const albOrigin = new origins.HttpOrigin(
        certificate && domainName ? domainName : alb.loadBalancerDnsName,
        {
          protocolPolicy: certificate
            ? cloudfront.OriginProtocolPolicy.HTTPS_ONLY
            : cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          readTimeout: cdk.Duration.seconds(60),
          ...(albOriginCustomHeaders ? { customHeaders: albOriginCustomHeaders } : {}),
        }
      );

      const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'SpaSecurityHeadersPolicy', {
        responseHeadersPolicyName: `med-verify-${envName}-spa-security-headers`,
        comment: 'CSP, HSTS, and browser hardening headers for Med-Verify SPA',
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: cdk.Duration.days(365),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          contentSecurityPolicy: {
            contentSecurityPolicy: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' https://accounts.google.com https://challenges.cloudflare.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://images.unsplash.com https://lh3.googleusercontent.com https://ui-avatars.com",
              "connect-src 'self' https://accounts.google.com https://challenges.cloudflare.com",
              "frame-src 'self' https://accounts.google.com https://challenges.cloudflare.com",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            {
              header: 'Permissions-Policy',
              value: 'geolocation=(self), camera=(self), microphone=()',
              override: true,
            },
          ],
        },
      });

      distribution = new cloudfront.Distribution(this, 'FrontendDistribution', {
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(frontendBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: securityHeadersPolicy,
          compress: true,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
          functionAssociations: [
            {
              function: spaRewriteFunction,
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
        additionalBehaviors: {
          '/api': {
            origin: albOrigin,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          },
          '/api/*': {
            origin: albOrigin,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          },
          '/health': {
            origin: albOrigin,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          },
        },
        defaultRootObject: 'index.html',
        priceClass: isProd ? cloudfront.PriceClass.PRICE_CLASS_ALL : cloudfront.PriceClass.PRICE_CLASS_100,
        enabled: true,
        comment: `Med-Verify Frontend - ${envName}`,
      });
    }

    // ==========================================
    // IAM Roles
    // ==========================================
    const passRoleTargets: string[] = [serverTaskDef.taskRole.roleArn];
    if (serverTaskDef.executionRole) {
      passRoleTargets.push(serverTaskDef.executionRole.roleArn);
    }

    // GitHub Actions deployment role (to be assumed by OIDC)
    const githubActionsRole = new iam.Role(this, 'GitHubActionsRole', {
      roleName: `med-verify-${envName}-github-actions`,
      assumedBy: new iam.FederatedPrincipal(
        `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`,
        {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
          },
          StringLike: {
            'token.actions.githubusercontent.com:sub': [
              'repo:Aditya-0x/MedTech:ref:refs/heads/main',
              'repo:Aditya-0x/MedTech:environment:staging',
              'repo:Aditya-0x/MedTech:environment:prod',
            ],
          },
        },
        'sts:AssumeRoleWithWebIdentity'
      ),
      description: 'Role for GitHub Actions to deploy Med-Verify',
      inlinePolicies: {
        DeployPolicy: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              actions: ['ecr:GetAuthorizationToken'],
              resources: ['*'],
            }),
            new iam.PolicyStatement({
              actions: [
                'ecr:BatchCheckLayerAvailability',
                'ecr:BatchGetImage',
                'ecr:CompleteLayerUpload',
                'ecr:GetDownloadUrlForLayer',
                'ecr:InitiateLayerUpload',
                'ecr:PutImage',
                'ecr:UploadLayerPart',
              ],
              resources: [serverRepo.repositoryArn],
            }),
            new iam.PolicyStatement({
              actions: ['ecs:DescribeTaskDefinition', 'ecs:RegisterTaskDefinition'],
              resources: ['*'],
            }),
            new iam.PolicyStatement({
              actions: ['ecs:UpdateService', 'ecs:DescribeServices'],
              resources: [serverService.service.serviceArn],
            }),
            new iam.PolicyStatement({
              actions: ['iam:PassRole'],
              resources: passRoleTargets,
              conditions: {
                StringEquals: {
                  'iam:PassedToService': 'ecs-tasks.amazonaws.com',
                },
              },
            }),
            new iam.PolicyStatement({
              actions: ['s3:PutObject', 's3:DeleteObject', 's3:ListBucket'],
              resources: [frontendBucket.bucketArn, `${frontendBucket.bucketArn}/*`],
            }),
            new iam.PolicyStatement({
              actions: ['cloudfront:ListDistributions'],
              resources: ['*'],
            }),
            ...(distribution
              ? [
                  new iam.PolicyStatement({
                    actions: ['cloudfront:CreateInvalidation'],
                    resources: [distribution.distributionArn],
                  }),
                ]
              : []),
            new iam.PolicyStatement({
              actions: ['sts:AssumeRole'],
              resources: [`arn:aws:iam::${this.account}:role/cdk-*`],
            }),
            new iam.PolicyStatement({
              actions: ['cloudformation:DescribeStacks'],
              resources: [
                `arn:aws:cloudformation:${this.region}:${this.account}:stack/MedVerify-${envName}/*`,
                `arn:aws:cloudformation:${this.region}:${this.account}:stack/CDKToolkit/*`,
              ],
            }),
            new iam.PolicyStatement({
              actions: ['ssm:GetParameter', 'ssm:PutParameter'],
              resources: [
                `arn:aws:ssm:${this.region}:${this.account}:parameter/med-verify/${envName}/*`,
                `arn:aws:ssm:${this.region}:${this.account}:parameter/cdk-bootstrap/*`,
              ],
            }),
          ],
        }),
      },
    });

    // ==========================================
    // SSM Parameters for easy reference (non-secret values only)
    // ==========================================
    const apiBaseUrl = certificate
      ? `https://${domainName || alb.loadBalancerDnsName}`
      : `http://${alb.loadBalancerDnsName}`;

    const frontendUrl = distribution
      ? `https://${distribution.distributionDomainName}`
      : frontendBucket.bucketWebsiteUrl;

    new ssm.StringParameter(this, 'DatabaseSecretArnParam', {
      parameterName: `/med-verify/${envName}/db-secret-arn`,
      stringValue: dbSecret.secretArn,
      description: 'Secrets Manager ARN for RDS PostgreSQL credentials',
      tier: ssm.ParameterTier.STANDARD,
    });

    new ssm.StringParameter(this, 'FrontendBucketNameParam', {
      parameterName: `/med-verify/${envName}/frontend-bucket-name`,
      stringValue: frontendBucket.bucketName,
      description: 'Frontend S3 bucket name',
    });

    new ssm.StringParameter(this, 'FrontendUrlParam', {
      parameterName: `/med-verify/${envName}/frontend-url`,
      stringValue: frontendUrl,
      description: 'Frontend Public URL',
    });

    new ssm.StringParameter(this, 'ApiUrlParam', {
      parameterName: `/med-verify/${envName}/api-url`,
      stringValue: apiBaseUrl,
      description: 'Backend ALB API URL',
    });

    // ==========================================
    // Outputs
    // ==========================================
    new cdk.CfnOutput(this, 'VPCId', {
      value: vpc.vpcId,
      exportName: `MedVerify-${envName}-VPCId`,
    });

    new cdk.CfnOutput(this, 'DatabaseEndpoint', {
      value: dbInstance.dbInstanceEndpointAddress,
      exportName: `MedVerify-${envName}-DatabaseEndpoint`,
    });

    new cdk.CfnOutput(this, 'DatabaseSecretArn', {
      value: dbSecret.secretArn,
      exportName: `MedVerify-${envName}-DatabaseSecretArn`,
    });

    new cdk.CfnOutput(this, 'ServerRepoUri', {
      value: serverRepo.repositoryUri,
      exportName: `MedVerify-${envName}-ServerRepoUri`,
    });

    new cdk.CfnOutput(this, 'FrontendBucketName', {
      value: frontendBucket.bucketName,
      exportName: `MedVerify-${envName}-FrontendBucketName`,
    });

    new cdk.CfnOutput(this, 'FrontendUrl', {
      value: frontendUrl,
      exportName: `MedVerify-${envName}-FrontendUrl`,
    });

    new cdk.CfnOutput(this, 'ApiUrl', {
      value: apiBaseUrl,
      exportName: `MedVerify-${envName}-ApiUrl`,
    });

    new cdk.CfnOutput(this, 'ALBDnsName', {
      value: alb.loadBalancerDnsName,
      exportName: `MedVerify-${envName}-ALBDnsName`,
    });

    new cdk.CfnOutput(this, 'GitHubActionsRoleArn', {
      value: githubActionsRole.roleArn,
      exportName: `MedVerify-${envName}-GitHubActionsRoleArn`,
    });

    new cdk.CfnOutput(this, 'ECSClusterName', {
      value: cluster.clusterName,
      exportName: `MedVerify-${envName}-ECSClusterName`,
    });

    new cdk.CfnOutput(this, 'ECSServiceName', {
      value: serverService.service.serviceName,
      exportName: `MedVerify-${envName}-ECSServiceName`,
    });
  }
}
