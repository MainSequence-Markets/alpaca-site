import {
  AccountWorkspace,
  managedBrokerCapabilities,
  type Account,
  type AccountDeleted,
  type AccountPresentation,
  type ManagedAccountOptions,
} from "@dev-mainsequence/markets-connectors";
import { ResourceIconLabelCell } from "@dev-mainsequence/command-center-sdk/views";
import { WalletCards } from "lucide-react";
import type { ApiTransport } from "./api";
import { RequestErrorDialog, RequestProgressDialog } from "./requestFeedback";

function formatSnapshotTime(value: unknown): string {
  if (!value || typeof value !== "string") return "Never";
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.valueOf()) ? value : timestamp.toLocaleString();
}

function formatHoldingQuantity(value: string | number | null): string {
  if (value === null) return "—";
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(
    Number(value),
  );
}

function formatAccountValue(value: unknown, currency?: string | null): string {
  if (value == null || value === "") return "—";
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return String(value);
  if (!currency) return new Intl.NumberFormat().format(numericValue);
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(numericValue);
  } catch {
    return `${new Intl.NumberFormat().format(numericValue)} ${currency}`;
  }
}

function plural(
  count: number,
  singular: string,
  pluralForm = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/** The delete preflight as the confirmation dialog's preflight panel shows it. */

function deletionDetails(result: AccountDeleted): string[] {
  const details = [
    `${plural(result.ended_portfolio_count, "portfolio")} ended; ${plural(result.deleted_portfolio_uids.length, "retired Portfolio")} deleted.`,
    `${plural(result.deleted_signal_uids.length, "signal")} deleted with ${result.deleted_signal_uids.length === 1 ? "its" : "their"} weights.`,
  ];
  if (result.kept_portfolio_uids.length > 0) {
    details.push(
      `${plural(result.kept_portfolio_uids.length, "retired Portfolio")} stay${result.kept_portfolio_uids.length === 1 ? "s" : ""} because another account's history names ${result.kept_portfolio_uids.length === 1 ? "it" : "them"}, with ${plural(result.kept_signal_uids.length, "signal")} ${result.kept_portfolio_uids.length === 1 ? "it follows" : "they follow"}.`,
    );
  }
  return details;
}

function ReviewValueList({
  label,
  values,
}: {
  label: string;
  values: readonly string[];
}) {
  return (
    <div className="result-group">
      <h4>{label}</h4>
      {values.length ? (
        <div className="tag-list">
          {values.map((value) => (
            <span className="tag" key={value}>
              {value}
            </span>
          ))}
        </div>
      ) : (
        <p className="form-note">None.</p>
      )}
    </div>
  );
}

const presentation: AccountPresentation = {
  formatTime: formatSnapshotTime,
  formatQuantity: formatHoldingQuantity,
  holdingAsset: (holding) => {
    const symbol = holding.extra_details?.symbol;
    return (
      <ResourceIconLabelCell
        icon={<WalletCards size={17} />}
        label={
          typeof symbol === "string" && symbol
            ? symbol
            : holding.asset_identifier
        }
        meta={symbol ? holding.asset_identifier : undefined}
      />
    );
  },
  access: (row) => (row.credentials_stored ? "Stored encrypted" : "Removed"),
  summary: (row) =>
    row.credential_source === "none"
      ? []
      : [
          {
            key: "source",
            label: "Credentials",
            value:
              row.credential_source === "imported"
                ? "Imported from Main Sequence Secrets"
                : "Stored by this application",
          },
          {
            key: "keys",
            label: "Keys",
            value: row.credentials_stored ? "Stored encrypted" : "Removed",
          },
          {
            key: "updated",
            label: "Credentials updated",
            value: row.credentials_updated_at
              ? formatSnapshotTime(row.credentials_updated_at)
              : "Not recorded",
          },
        ],
  metrics: (row) =>
    (["equity", "cash", "buying_power"] as const).map((key) => ({
      key,
      label: { equity: "Equity", cash: "Cash", buying_power: "Buying power" }[
        key
      ],
      value: String(row[key] ?? "—"),
      display: formatAccountValue(row[key], row.currency),
    })),
  syncFeedback: ({ pending, error, dismiss }) => (
    <>
      {pending && (
        <RequestProgressDialog
          open
          title="Syncing holdings"
          message="Capturing positions and checking allocation."
        />
      )}
      {error && (
        <RequestErrorDialog
          open
          title="Account sync failed"
          message={error}
          onClose={dismiss}
        />
      )}
    </>
  ),
};

const managed: ManagedAccountOptions = {
  paperLabel: "Paper",
  liveLabel: "Live",
  agentName: "Alpaca Agent",
  rejectedCode: "alpaca_credentials_rejected",
  rejectionMessage: (environment) =>
    "Alpaca rejected these credentials. Check that both keys are correct and belong to a " +
    environment +
    " trading account.",
  rotationLabels: { api_key: "New API key", secret_key: "New secret key" },
  deleteLabel: "Delete account",
  ownershipError: "This Alpaca account is registered to another owner.",
  deletionReceipt: (result) => (
    <ul>
      {deletionDetails(result).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  ),
  help: (
    <p className="form-note">
      Registration resolves every non-zero holding before saving the account.
      Alpaca keys are stored encrypted and this application never displays them
      again. Enter them here only, never in the Agent conversation.
    </p>
  ),
  review: (plan) => {
    const ids =
      "alpaca_asset_ids_to_register" in plan &&
      plan.alpaca_asset_ids_to_register;
    return (
      <>
        <ReviewValueList
          label="Alpaca assets to register"
          values={
            Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []
          }
        />
        {!plan.cash_asset_identifiers_to_ensure?.length && (
          <ReviewValueList label="Cash assets to ensure" values={[]} />
        )}
        <h4>Key storage</h4>
        <p>
          The review writes nothing. Keys are stored encrypted only when
          registration succeeds.
        </p>
      </>
    );
  },
};

function details(account: Account) {
  return (
    <>
      {!account.credentials_stored && (
        <p role="note">
          This account&apos;s keys were removed. The account and its history
          stay. Enter new keys with Edit to resume scheduled runs.
        </p>
      )}
      <p className="form-note">
        Sync saves a new Alpaca snapshot and allocates it to the account target
        when possible. It places no orders.
      </p>
    </>
  );
}

export function AccountsPage({
  transport,
  initialAccount,
  sessionKey,
}: {
  transport: ApiTransport;
  initialAccount?: Account;
  sessionKey: string;
}) {
  return (
    <AccountWorkspace
      provider="Alpaca"
      sessionKey={sessionKey}
      transport={transport}
      initialAccount={initialAccount}
      details={details}
      legacyCapabilities={managedBrokerCapabilities}
      managed={managed}
      presentation={presentation}
    />
  );
}
