import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAgentNames } from '../agentNames';
import { describeApiError } from '../apiErrors';
import { useApiResource } from '../useApiResource';
import type { ExecutionRecord, QueueSummary, ExecutionStatus } from '../types';
import { AgentName, EmptyState, PaginationFooter, Skeleton } from '../components';

type StatusFilter = 'all' | ExecutionStatus;

const FILTER_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'queued', label: 'Queued' },
  { value: 'executing', label: 'Executing' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'failed', label: 'Failed' },
  { value: 'dead_letter', label: 'Dead Letter' },
  { value: 'cancelled', label: 'Cancelled' },
];

const PAGE_SIZE = 50;

function statusLabel(status: ExecutionStatus): string {
  switch (status) {
    case 'queued': return 'Queued';
    case 'executing': return 'Executing';
    case 'submitted': return 'Submitted';
    case 'confirmed': return 'Confirmed';
    case 'failed': return 'Failed';
    case 'dead_letter': return 'Dead Letter';
    case 'cancelled': return 'Cancelled';
    case 'requires_approval': return 'Requires Approval';
  }
}

function statusClass(status: ExecutionStatus): string {
  switch (status) {
    case 'queued': return 'badge-info';
    case 'executing': return 'badge-warn';
    case 'submitted': return 'badge-ok';
    case 'confirmed': return 'badge-ok';
    case 'failed': return 'badge-err';
    case 'dead_letter': return 'badge-err';
    case 'cancelled': return 'badge-neutral';
    case 'requires_approval': return 'badge-warn';
  }
}

function inferRetrying(e: ExecutionRecord): boolean {
  return e.status === 'failed' && e.nextRetryAt !== null && e.errorClass === 'transient';
}

export default function Executions({ onExecutionClick }: { onExecutionClick?: (id: string) => void }) {
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const agentNames = useAgentNames();
  // Bumped on every filter change so an in-flight "Load more" for the previous
  // filter cannot append its rows to the new filter's list.
  const filterGeneration = useRef(0);

  const {
    data: queue,
    error: queueError,
    reload: retryQueue,
  } = useApiResource<QueueSummary>(
    () => api.getQueueStatus(),
    [],
    { errorFallback: 'Failed to load queue status' },
  );

  const {
    data: executions,
    setData: setExecutions,
    loading,
    error,
    reload: retry,
  } = useApiResource<ExecutionRecord[]>(
    async () => {
      // Status filtering is server-side (#269): each filter starts again at offset 0,
      // and hasMore / the item count describe the filtered set.
      const r = filter === 'all'
        ? await api.listAllExecutions(PAGE_SIZE, 0)
        : await api.listAllExecutions(PAGE_SIZE, 0, filter);
      setHasMore(r.hasMore);
      setNextOffset(r.executions.length);
      setLoadMoreError(null);
      return r.executions;
    },
    [filter],
    { errorFallback: 'Failed to load executions' },
  );

  const changeFilter = (next: StatusFilter) => {
    if (next === filter) return;
    filterGeneration.current += 1;
    setHasMore(false);
    setNextOffset(0);
    setLoadMoreError(null);
    setLoadingMore(false);
    setFilter(next);
  };

  const loadMore = () => {
    const generation = filterGeneration.current;
    setLoadingMore(true);
    const request = filter === 'all'
      ? api.listAllExecutions(PAGE_SIZE, nextOffset)
      : api.listAllExecutions(PAGE_SIZE, nextOffset, filter);
    request
      .then((r) => {
        if (generation !== filterGeneration.current) return;
        setExecutions((prev) => (prev ?? []).concat(r.executions));
        setHasMore(r.hasMore);
        setNextOffset((prev) => prev + r.executions.length);
        setLoadMoreError(null);
      })
      .catch((e: unknown) => {
        if (generation !== filterGeneration.current) return;
        setLoadMoreError(describeApiError(e, 'Failed to load more executions'));
      })
      .finally(() => {
        if (generation === filterGeneration.current) setLoadingMore(false);
      });
  };

  const retryLoadMore = () => {
    setLoadMoreError(null);
    loadMore();
  };

  // First load: same full-page states as before. After that, the filter bar stays
  // mounted and only the list area shows loading / error for a filter change.
  const firstLoad = executions === null;
  if (firstLoad && loading) return <Skeleton label="Loading executions..." />;
  if (firstLoad && error) return <EmptyState title="Failed to load executions" message={error} error={true} actionLabel="Retry" onAction={retry} />;
  if (executions === null) return <Skeleton label="Loading executions..." />;

  return (
    <section>
      <div className="page-header">
        <div>
          <h1>Executions</h1>
          <p className="muted">Execution history and run status for your agents.</p>
        </div>
      </div>

      {queueError ? (
        <div className="error-banner" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-sm)', marginBottom: 'var(--space-md)' }}>
          <span>{queueError}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={retryQueue}>Retry</button>
        </div>
      ) : queue && (
        <div className="cards" style={{ marginBottom: 'var(--space-md)' }}>
          <Card title="Queue Running" value={queue.running ? 'Yes' : 'No'} />
          <Card title="Queued" value={String(queue.byStatus['queued'] ?? 0)} />
          <Card title="Executing" value={String(queue.byStatus['executing'] ?? 0)} />
          <Card title="Retrying" value={String(queue.retrying ?? 0)} />
          <Card title="Failed" value={String(queue.byStatus['failed'] ?? 0)} />
          <Card title="Dead Letter" value={String(queue.byStatus['dead_letter'] ?? 0)} />
        </div>
      )}

      <div className="filter-bar">
        <label htmlFor="executions-status-filter">Status:</label>
        <select id="executions-status-filter" value={filter} onChange={(e) => changeFilter(e.target.value as StatusFilter)}>
          {FILTER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>

      {loading ? (
        <Skeleton label="Loading executions..." />
      ) : error ? (
        <EmptyState title="Failed to load executions" message={error} error={true} actionLabel="Retry" onAction={retry} />
      ) : executions.length === 0 ? (
        <EmptyState
          title="No executions found"
          message={filter === 'all'
            ? 'Executions will appear here when an approved intent enters the execution queue.'
            : 'No executions match the selected filter.'}
        />
      ) : (
        <div className="table-wrapper">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Agent</th>
                <th>Intent</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Attempt</th>
                <th>Next Retry</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {executions.map((e) => {
                const isRetrying = inferRetrying(e);
                const statusDisplay = isRetrying ? 'Retrying' : statusLabel(e.status);
                const statusCls = isRetrying ? 'badge-warn' : statusClass(e.status);
                return (
                  <tr
                    key={e.id}
                    onClick={() => onExecutionClick?.(e.id)}
                    style={{ cursor: onExecutionClick ? 'pointer' : undefined }}
                  >
                    <td>
                      {e.id ? (
                        <Link to={`/executions/${encodeURIComponent(e.id)}`} className="table-row-link">
                          <code>{e.id.slice(0, 8)}</code>
                        </Link>
                      ) : (
                        <code>{e.id.slice(0, 8)}</code>
                      )}
                    </td>
                    <td><AgentName agentId={e.agentId} agentNames={agentNames} /></td>
                    <td>{e.intent.type}</td>
                    <td>{e.intent.type === 'payment' ? `${e.intent.amount} ${(e.intent.assetDetails as { code?: string } | undefined)?.code ?? e.intent.asset}` : '-'}</td>
                    <td>
                      <span className={`badge ${statusCls}`}>
                        {statusDisplay}
                        {e.status === 'dead_letter' && ' ⚠'}
                      </span>
                    </td>
                    <td>{e.attempt > 0 ? String(e.attempt) : '-'}</td>
                    <td>{e.nextRetryAt ? new Date(e.nextRetryAt).toLocaleString() : '-'}</td>
                    <td>{new Date(e.createdAt).toLocaleString()}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && (
        <PaginationFooter hasMore={hasMore} loadingMore={loadingMore} onLoadMore={loadMore} itemCount={executions.length} />
      )}
      {!loading && loadMoreError && <div className="error" role="alert">{loadMoreError} <button className="btn btn-secondary btn-sm" onClick={retryLoadMore}>Retry</button></div>}
    </section>
  );
}

function Card({ title, value }: { title: string; value: string }) {
  return (
    <div className="card">
      <div className="card-title">{title}</div>
      <div className="card-value">{value}</div>
    </div>
  );
}

