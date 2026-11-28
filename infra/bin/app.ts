#!/usr/bin/env node
import { App } from "aws-cdk-lib";
import { AcuZeroLabStack } from "../lib/acu-zero-lab-stack";

const app = new App();

new AcuZeroLabStack(app, "AcuZeroLabStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "ap-northeast-1",
  },
  // 実験パラメータ（cdk deploy -c key=value で上書きできる）
  experiment: {
    healthCheckPath: app.node.tryGetContext("healthCheckPath") ?? "/health",
    poolMin: String(app.node.tryGetContext("poolMin") ?? "0"),
    poolIdleTimeoutMs: String(app.node.tryGetContext("poolIdleTimeoutMs") ?? "10000"),
    secondsUntilAutoPause: Number(app.node.tryGetContext("secondsUntilAutoPause") ?? 300),
  },
});
