import { useEffect, useMemo, useState } from "react";
import { Button, Field, Input, Label } from "@dev-mainsequence/command-center-sdk/controls";
import { ApplicationCard } from "@dev-mainsequence/command-center-sdk/layout";
import { ResourcePicker } from "@dev-mainsequence/command-center-sdk/views";
import {
  API_ENDPOINTS, createApiClient, type ApiTransport, type Asset, type BarObservation,
  type BarResolution, type ResourceCollection,
} from "./api";
import { shortUid } from "./lookups";

type Client = ReturnType<typeof createApiClient>;
const pageSize = 25;

function describe(error: unknown) {
  return error instanceof Error ? error.message : "The request failed.";
}

// Resolve only the saved selection. Searching for new assets stays server-side.
async function assetNames(api: Client, uids: readonly string[], signal: AbortSignal) {
  const values = new Map<string, Asset>();
  for (let offset = 0; offset < uids.length; offset += 100) {
    const params = new URLSearchParams({ limit: "100", offset: "0" });
    for (const uid of uids.slice(offset, offset + 100)) params.append("uid", uid);
    const page = await api.get<ResourceCollection<Asset>>(`${API_ENDPOINTS.assets}?${params}`, signal);
    for (const asset of page.items) values.set(asset.uid, asset);
  }
  return values;
}

function assetOption(asset: Asset) {
  return { value: asset.uid, label: asset.ticker, subtitle: asset.name ?? asset.unique_identifier };
}

export function RegisteredAssetPicker({ transport, value, onChange, disabled }: {
  transport: ApiTransport; value: readonly string[]; onChange: (uids: readonly string[]) => void; disabled: boolean;
}) {
  const api = useMemo(() => createApiClient(transport), [transport]);
  const [initial] = useState(value);
  const [saved, setSaved] = useState(new Map<string, Asset>());
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<ResourceCollection<Asset>>();
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    assetNames(api, initial, controller.signal).then(result => {
      if (!controller.signal.aborted) setSaved(previous => new Map([...result, ...previous]));
    }).catch(reason => { if (!controller.signal.aborted) setNameError(describe(reason)); });
    return () => controller.abort();
  }, [api, initial]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setPage(undefined);
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: search.trim(), limit: "100", offset: "0", ordering: "ticker" });
      api.get<ResourceCollection<Asset>>(`${API_ENDPOINTS.assets}?${params}`, controller.signal)
        .then(result => { if (!controller.signal.aborted) setPage(result); })
        .catch(reason => { if (!controller.signal.aborted) setError(describe(reason)); });
    }, 250);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, search]);
  const available = new Map(saved);
  for (const asset of page?.items ?? []) available.set(asset.uid, asset);
  const options = Array.from(new Set([...value, ...(page?.items ?? []).map(asset => asset.uid)])).map(uid => {
    const item = available.get(uid);
    return item ? assetOption(item) : { value: uid, label: "Saved asset " + shortUid(uid) };
  });
  return <div className="field field--wide">
    <Label id="registered-assets">Registered assets</Label>
    <ResourcePicker mode="multiple" fullWidth searchable ariaLabelledBy="registered-assets"
      placeholder="Choose registered assets" searchPlaceholder="Search by ticker or name"
      options={options} disabled={disabled} value={value} loading={!page && !error}
      searchValue={search} onSearchValueChange={setSearch}
      onValueChange={next => { setSaved(available); onChange(next); }} />
    <small>{value.length} selected{page?.pageInfo.hasNextPage && " · Showing the first 100 matches. Refine your search."}</small>
    {(error || nameError) && <p role="alert">{error || nameError}</p>}
  </div>;
}

function displayDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "No observations";
}

export function BarInspection({ transport, resolution, onBack, onUpdate, busy, revision }: {
  transport: ApiTransport; resolution: BarResolution; onBack: () => void; onUpdate: () => void;
  busy: boolean; revision: number;
}) {
  const api = useMemo(() => createApiClient(transport), [transport]);
  const { dataset, configuration, source_snapshot: snapshot } = resolution;
  const [asset, setAsset] = useState(resolution.asset_identifiers[0] ?? "");
  const [names, setNames] = useState(new Map<string, Asset>());
  const [nameError, setNameError] = useState("");
  const [offset, setOffset] = useState(0);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState<ResourceCollection<BarObservation>>();
  const [coverage, setCoverage] = useState(dataset);
  const [coverageError, setCoverageError] = useState("");
  const path = API_ENDPOINTS.datasets + "/" + encodeURIComponent(dataset.uid);
  useEffect(() => {
    const controller = new AbortController();
    assetNames(api, resolution.asset_uids, controller.signal).then(items => {
      if (!controller.signal.aborted) setNames(new Map(Array.from(items.values(), item => [item.unique_identifier, item])));
    }).catch(reason => { if (!controller.signal.aborted) setNameError(describe(reason)); });
    return () => controller.abort();
  }, [api, resolution]);
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    setCoverageError("");
    api.get<typeof dataset>(path, controller.signal).then(result => {
      if (!controller.signal.aborted) setCoverage(result);
    }).catch(reason => { if (!controller.signal.aborted) setCoverageError(describe(reason)); });
    return () => controller.abort();
  }, [api, path, revision]);
  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError("");
    if (!asset) return;
    if (start && end && start > end) {
      setError("The start date must be on or before the end date.");
      return;
    }
    const params = new URLSearchParams({
      asset_identifier: asset, ordering: "-time_index", limit: String(pageSize), offset: String(offset),
    });
    if (start) params.set("start", start + "T00:00:00Z");
    if (end) params.set("end", end + "T23:59:59.999999Z");
    api.get<ResourceCollection<BarObservation>>(`${path}/observations?${params}`, controller.signal)
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(describe(reason)); });
    return () => controller.abort();
  }, [api, path, asset, offset, start, end, revision]);
  return <ApplicationCard header={<div className="section-heading">
    <h2>{configuration.name}</h2><Button variant="secondary" onClick={onBack}>Back to bars</Button>
  </div>}>
    <div className="workflow-form">
      <div className="section-heading">
        <h3>{dataset.frequency_id} · {dataset.feed.toUpperCase()} · {dataset.adjustment === "raw" ? "Unadjusted" : "Adjustment " + dataset.adjustment}</h3>
        <Button variant="primary" disabled={busy || !configuration.enabled || !resolution.asset_count} onClick={onUpdate}>Update bars</Button>
      </div>
      <p>{resolution.asset_count} resolved assets · {coverage.row_count.toLocaleString()} rows across the shared dataset</p>
      {coverageError && <p role="alert">Could not refresh coverage. {coverageError}</p>}
      <p>Shared coverage · {displayDate(coverage.earliest_observation)} – {displayDate(coverage.latest_observation)}</p>
      {typeof snapshot?.snapshot_time === "string" && <p>Holdings snapshot · {displayDate(snapshot.snapshot_time)}</p>}
      <p className="form-note">Updating submits a Job for all assets resolved when it runs. The filters below only change the history shown here.</p>
      <div className="form-grid">
        <div className="field"><Label id="bars-asset">Asset</Label>
          <ResourcePicker mode="single" searchable fullWidth ariaLabelledBy="bars-asset" value={asset}
            onValueChange={value => { setAsset(value); setOffset(0); }}
            options={resolution.asset_identifiers.map(identifier => {
              const item = names.get(identifier);
              return { value: identifier, label: item?.ticker ?? identifier, subtitle: item?.name ?? undefined };
            })} />
          {nameError && <small role="alert">{nameError}</small>}
        </div>
        <Field label="From (UTC)"><Input type="date" value={start} onChange={event => { setStart(event.target.value); setOffset(0); }} /></Field>
        <Field label="Through (UTC)"><Input type="date" value={end} onChange={event => { setEnd(event.target.value); setOffset(0); }} /></Field>
      </div>
      {error ? <p role="alert">{error}</p> : !asset ? <p>No assets in this scope.</p> : !page ? <p role="status">Loading observations…</p> :
        !page.items.length ? <p>No stored observations for this asset and date range.</p> : <>
          <p>{page.pageInfo.totalItems} matching bars · Newest on this page {displayDate(page.items[0].time_index)}</p>
          <div className="observation-grid"><table>
            <thead><tr>{["Close time (UTC)", "Open time (UTC)", "Open", "High", "Low", "Close", "Volume"].map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{page.items.map(row => <tr key={row.time_index}>
              <th scope="row">{new Date(row.time_index).toISOString().replace("T", " ").slice(0, 19)}</th>
              <td>{row.open_time ? new Date(row.open_time).toISOString().replace("T", " ").slice(0, 19) : "—"}</td>
              {[row.open, row.high, row.low, row.close, row.volume].map((value, i) => <td key={i}>{value ?? "—"}</td>)}
            </tr>)}</tbody>
          </table></div>
          <div className="form-actions">
            <Button variant="secondary" disabled={!page.pageInfo.hasPreviousPage} onClick={() => setOffset(offset - pageSize)}>Newer</Button>
            <Button variant="secondary" disabled={!page.pageInfo.hasNextPage} onClick={() => setOffset(offset + pageSize)}>Older</Button>
          </div>
        </>}
    </div>
  </ApplicationCard>;
}
