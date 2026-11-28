import * as path from "node:path";
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import { Construct } from "constructs";

export interface ExperimentProps {
  /** ALB のヘルスチェックパス。"/health"（DB に触らない）か "/health/deep"（SELECT 1） */
  healthCheckPath: string;
  /** pg Pool の min。1 以上で接続が張りっぱなしになる */
  poolMin: string;
  /** pg Pool の idleTimeoutMillis。0 でアイドル接続を閉じない */
  poolIdleTimeoutMs: string;
  /** 接続がなくなってから一時停止するまでの秒数（300〜86400） */
  secondsUntilAutoPause: number;
}

export interface AcuZeroLabStackProps extends StackProps {
  experiment: ExperimentProps;
}

const CLUSTER_ID = "acu-zero-lab";
const WRITER_ID = "acu-zero-lab-writer";

export class AcuZeroLabStack extends Stack {
  constructor(scope: Construct, id: string, props: AcuZeroLabStackProps) {
    super(scope, id, props);
    const { experiment } = props;

    // ---------------------------------------------------------------
    // VPC: NAT Gateway なし（コスト削減）。
    //   ECS は public subnet + public IP、Aurora は isolated subnet
    // ---------------------------------------------------------------
    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        { name: "public", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        { name: "db", subnetType: ec2.SubnetType.PRIVATE_ISOLATED, cidrMask: 24 },
      ],
    });

    // ---------------------------------------------------------------
    // Aurora Serverless v2 (PostgreSQL) — 最小 0 ACU で自動一時停止を有効化
    //   0 ACU 対応: Aurora PostgreSQL 16.3+ / 15.7+ / 14.12+ / 13.15+、Aurora MySQL 3.08.0+
    // ---------------------------------------------------------------
    const db = new rds.DatabaseCluster(this, "Db", {
      clusterIdentifier: CLUSTER_ID,
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        version: rds.AuroraPostgresEngineVersion.VER_18_6,
      }),
      writer: rds.ClusterInstance.serverlessV2("writer", {
        instanceIdentifier: WRITER_ID,
      }),
      serverlessV2MinCapacity: 0,
      serverlessV2MaxCapacity: 2,
      serverlessV2AutoPauseDuration: Duration.seconds(experiment.secondsUntilAutoPause),
      credentials: rds.Credentials.fromGeneratedSecret("postgres", {
        secretName: `${CLUSTER_ID}/db-credentials`,
      }),
      defaultDatabaseName: "app",
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      storageEncrypted: true,
      // ハンズオン用: 消しやすくする（本番では外すこと）
      removalPolicy: RemovalPolicy.DESTROY,
      deletionProtection: false,
      // ※ RDS Proxy を付けると Proxy が接続を保持するため一時停止しなくなる
    });

    // ---------------------------------------------------------------
    // ECS Fargate + ALB (Hono API)
    // ---------------------------------------------------------------
    const cluster = new ecs.Cluster(this, "Cluster", { vpc });
    const secret = db.secret!;
    secret.applyRemovalPolicy(RemovalPolicy.DESTROY);

    const logGroup = new logs.LogGroup(this, "ApiLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const service = new ecsPatterns.ApplicationLoadBalancedFargateService(this, "Api", {
      cluster,
      cpu: 256,
      memoryLimitMiB: 512,
      desiredCount: 1,
      assignPublicIp: true,
      taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
      circuitBreaker: { rollback: true },
      healthCheckGracePeriod: Duration.seconds(120),
      minHealthyPercent: 100,
      taskImageOptions: {
        image: ecs.ContainerImage.fromAsset(path.join(__dirname, "../../api"), {
          platform: Platform.LINUX_AMD64, // Apple Silicon でビルドしても x86_64 イメージにする
        }),
        containerPort: 3000,
        logDriver: ecs.LogDrivers.awsLogs({
          streamPrefix: "api",
          logGroup,
        }),
        environment: {
          PORT: "3000",
          DB_POOL_MAX: "5",
          DB_POOL_MIN: experiment.poolMin,
          DB_POOL_IDLE_TIMEOUT_MS: experiment.poolIdleTimeoutMs,
          DB_CONNECT_TIMEOUT_MS: "30000",
        },
        secrets: {
          DB_HOST: ecs.Secret.fromSecretsManager(secret, "host"),
          DB_PORT: ecs.Secret.fromSecretsManager(secret, "port"),
          DB_NAME: ecs.Secret.fromSecretsManager(secret, "dbname"),
          DB_USER: ecs.Secret.fromSecretsManager(secret, "username"),
          DB_PASSWORD: ecs.Secret.fromSecretsManager(secret, "password"),
        },
      },
    });

    // ALB のヘルスチェック。ここが DB に触るかどうかで一時停止の可否が変わる
    service.targetGroup.configureHealthCheck({
      path: experiment.healthCheckPath,
      interval: Duration.seconds(30),
      timeout: Duration.seconds(25), // deep の場合、再開待ち（~15 秒）でも落ちないように
      healthyThresholdCount: 2,
      unhealthyThresholdCount: 5,
    });
    service.targetGroup.setAttribute("deregistration_delay.timeout_seconds", "10");

    db.connections.allowDefaultPortFrom(service.service, "from ECS API");

    // ---------------------------------------------------------------
    // CloudWatch ダッシュボード: 一時停止の様子を見る
    // ---------------------------------------------------------------
    const metric = (metricName: string, statistic = "Average") =>
      new cloudwatch.Metric({
        namespace: "AWS/RDS",
        metricName,
        dimensionsMap: { DBInstanceIdentifier: WRITER_ID },
        statistic,
        period: Duration.minutes(1),
      });

    const dashboard = new cloudwatch.Dashboard(this, "Dashboard", {
      dashboardName: "acu-zero-lab",
      defaultInterval: Duration.hours(3),
    });
    dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "ServerlessDatabaseCapacity (ACU) — 0 なら一時停止中",
        left: [metric("ServerlessDatabaseCapacity", "Minimum"), metric("ServerlessDatabaseCapacity", "Maximum")],
        width: 12,
      }),
      new cloudwatch.GraphWidget({
        title: "DatabaseConnections / ConnectionAttempts — 一時停止を妨げている犯人探し",
        left: [metric("DatabaseConnections", "Maximum"), metric("ConnectionAttempts", "Sum")],
        width: 12,
      }),
    );

    // ---------------------------------------------------------------
    // Outputs
    // ---------------------------------------------------------------
    new CfnOutput(this, "ApiUrl", { value: `http://${service.loadBalancer.loadBalancerDnsName}` });
    new CfnOutput(this, "DbClusterId", { value: CLUSTER_ID });
    new CfnOutput(this, "DbWriterInstanceId", { value: WRITER_ID });
    new CfnOutput(this, "EcsClusterName", { value: cluster.clusterName });
    new CfnOutput(this, "EcsServiceName", { value: service.service.serviceName });
    new CfnOutput(this, "LogGroupName", { value: logGroup.logGroupName });
  }
}
