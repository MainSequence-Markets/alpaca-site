import {readFileSync} from "node:fs";
// No network, broker, token or running services. Use the actual sibling API schema.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import ts from "typescript";
import { backendRoot, SITE_ROOT } from "../scripts/dev-stack.mjs";
import { API_ENDPOINTS as paths } from "../src/api.ts";

const backend = backendRoot();
const contract = execFileSync(resolve(backend, ".venv/bin/python"), ["-B", "-c", `
import json
from alpaca_connectors.api.app.main import create_app
from alpaca_connectors.api.app.routers import (
    accounts, assets, holdings, bar_configurations, portfolio_configurations, signal_definitions,
)
discovery = [
    accounts.accounts_discovery(), assets.assets_discovery(),
    holdings.holdings_discovery("test"), holdings.holdings_latest_discovery("test"),
    bar_configurations.configurations_discovery(),
    portfolio_configurations.portfolio_configurations_discovery(),
    portfolio_configurations.rebalance_configurations_discovery(),
    signal_definitions.signal_definitions_discovery(),
]
print(json.dumps({"api": create_app().openapi(),
                  "discovery": [r.model_dump(mode="json", by_alias=True) for r in discovery]}))
`], { cwd: backend, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
const { api, discovery } = JSON.parse(contract.trim().split("\n").at(-1));
const schemas = api.components.schemas;
const program = ts.createProgram([resolve(SITE_ROOT, "src/api.ts")], { noEmit: true });
const checker = program.getTypeChecker();
const source = program.getSourceFile(resolve(SITE_ROOT, "src/api.ts"));

// Both endpoints expose the same operation. Resolve its component from the wire
// contract so moving a Python model between packages cannot break this check.
const syncPath = paths.accounts + "/{account_uid}/actions/sync";
const operationPath = "/v1/operations/{operation_uid}";
const responseRef = (method, path) => api.paths[path]?.[method]?.responses[200]?.content?.["application/json"]?.schema?.$ref;
const syncRef = responseRef("post", syncPath);
assert.match(syncRef, /^#\/components\/schemas\/[^/]+$/, "Missing account sync response schema");
assert.equal(responseRef("get", operationPath), syncRef, "Account sync and operation lookup must agree");

// The shared package now owns the full sync projection and the account routes.
const shared = JSON.parse(readFileSync(new URL(import.meta.resolve("@dev-mainsequence/markets-connectors/schema")), "utf8"));
const syncSchema = schemas[syncRef.split("/").at(-1)];
for (const field of Object.keys(shared.components.schemas.AccountSyncOperation.properties))
  assert.ok(Object.hasOwn(syncSchema.properties, field), "Missing operation field " + field);
for (const [path, methods] of Object.entries(shared.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    if (operation.operationId !== "recover") assert.ok(api.paths[path]?.[method], method + " " + path);
  }
}
const projections = {
  AssetRegistrationExecuteResponse: "AssetRegistrationExecuteResponse",

  BarConfiguration: "BarConfigurationResponse",
  BarResolution: "BarConfigurationResolutionResponse",
  MarketDataset: "MarketDataDatasetResponse",
  JobRunAccepted: "BarConfigurationUpdateAcceptedResponse",
  JobRunStatus: "JobRunStatusResponse",
  PortfolioRun: "PortfolioJobRunResponse",
  PortfolioConfiguration: "PortfolioConfigurationResponse",
  PortfolioConfigurationDetail: "PortfolioConfigurationDetailResponse",
  PortfolioRebalanceConfiguration: "PortfolioRebalanceConfigurationResponse",
  SignalObservations: "SignalObservationsResponse",
};

for (const [view, schema] of Object.entries(projections)) {
  const declaration = source.statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === view);
  assert.ok(declaration, view);
  assert.ok(schemas[schema]?.properties, `Missing response schema for ${view} (${schema})`);
  for (const field of checker.getTypeAtLocation(declaration).getProperties()) {
    assert.ok(Object.hasOwn(schemas[schema].properties, field.name), `${schema} no longer returns ${view}.${field.name}`);
  }
}
assert.deepEqual(schemas.PortfolioRebalanceConfigurationResponse.properties.strategy.enum.sort(),
  ["calendar_event_signal", "immediate_signal"]);
assert.deepEqual(Object.keys(schemas.PortfolioJobRunAcceptedResponse.properties).sort(),
  Object.keys(schemas.BarConfigurationUpdateAcceptedResponse.properties).sort());

for (const path of Object.values(paths)) assert.ok(api.paths[path], `Missing ${path}`);
for (const [method, path, status] of [
  ["post", syncPath, 200],
  ["get", paths.accounts + "/{account_uid}/holdings", 200],
  ["get", paths.accounts + "/{account_uid}/holdings/latest", 200],
  ["post", paths.barConfigurations + "/{configuration_uid}/actions/resolve", 200],
  ["post", paths.barConfigurations + "/{configuration_uid}/actions/update", 202],
  ["get", paths.datasets + "/{dataset_uid}/observations", 200],
  ["get", paths.signalDefinitions + "/{definition_uid}/weights", 200],
  ["post", paths.portfolioConfigurations + "/{configuration_uid}/actions/run", 202],
  ["get", paths.portfolioConfigurations + "/{configuration_uid}/runs", 200],
  ["get", "/v1/operations/job-runs/{job_run_uid}", 200],
]) assert.ok(api.paths[path]?.[method]?.responses[status], `${method} ${path} should return ${status}`);

for (const resource of discovery) {
  assert.equal(resource.contract, "command-center.resource_discovery@v1");
  for (const column of resource.list.columns) {
    assert.ok(column.value_path || column.value || column.data_type, `Missing metadata for ${resource.resource.id}.${column.id}`);
  }
}
console.log(`Matched ${Object.keys(projections).length} site projections and ${discovery.length} discovery contracts against the Python API.`);
