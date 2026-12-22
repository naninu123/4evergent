import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Executions from '../Executions';

// Mock API — hoisted so vi.fn references are available in the mock factory
const { mockListAllExecutions, mockGetQueueStatus, mockGetAgent, mockListAgentExecutions, mockListActivity, mockListAgents, mockListAllAgents } = vi.hoisted(() => ({
  mockListAllExecutions: vi.fn(),
  mockGetQueueStatus: vi.fn(),
  mockGetAgent: vi.fn(),
  mockListAgentExecutions: vi.fn(),
  mockListActivity: vi.fn(),
  mockListAgents: vi.fn(),
  mockListAllAgents: vi.fn(),
}));

vi.mock('../../api', () => ({
  api: {
    listAllExecutions: mockListAllExecutions,
    getQueueStatus: mockGetQueueStatus,
    getAgent: mockGetAgent,
    listAgentExecutions: mockListAgentExecutions,
    listActivity: mockListActivity,
    listAgents: mockListAgents,
    listAllAgents: mockListAllAgents,
  },
}));

describe('Executions page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state', () => {
    mockListAllExecutions.mockReturnValue(new Promise(() => {}));
    mockGetQueueStatus.mockReturnValue(new Promise(() => {}));
    render(<MemoryRouter><Executions /></MemoryRouter>);
    expect(screen.getByText('Loading executions...')).toBeInTheDocument();
  });

  it('renders the standard page header with title and subtitle', async () => {
    mockListAllExecutions.mockResolvedValue({ executions: [] });
    mockGetQueueStatus.mockResolvedValue({ running: false, byStatus: {} });
    const { container } = render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'Executions' })).toBeInTheDocument();
    });
    const header = container.querySelector('.page-header');
    expect(header).not.toBeNull();
    expect(header?.querySelector('h1')?.textContent).toBe('Executions');
    expect(header?.querySelector('p.muted')?.textContent).toBe(
      'Execution history and run status for your agents.',
    );
  });

  it('renders empty state when no executions', async () => {
    mockListAllExecutions.mockResolvedValue({ executions: [] });
    mockGetQueueStatus.mockResolvedValue({ running: false, byStatus: {} });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getByText('No executions found')).toBeInTheDocument();
    });
  });

  it('renders error state', async () => {
    mockListAllExecutions.mockRejectedValue(new Error('API error'));
    mockGetQueueStatus.mockResolvedValue({ running: false, byStatus: {} });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getByText('API error')).toBeInTheDocument();
    });
  });

  it('renders execution list with correct data', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-1',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'submitted',
          policyDecision: null,
          simulationResult: null,
          txHash: 'tx-hash-1',
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: { submitted: 1 } });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getByText('exec-1'.slice(0, 8))).toBeInTheDocument();
    });
  });

  it('renders a View execution link per row with correct href', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-1',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'submitted',
          policyDecision: null,
          simulationResult: null,
          txHash: 'tx-hash-1',
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: { submitted: 1 } });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      const link = screen.getByRole('link', { name: /exec-1/ });
      expect(link).toHaveAttribute('href', '/executions/exec-1');
    });
  });

  it('does not render a link when execution id is missing', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: '',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'queued',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: null,
          attempt: 0,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    mockGetQueueStatus.mockResolvedValue({ running: false, byStatus: {} });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });

  it('renders dead-letter status correctly', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-dl',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'dead_letter',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: 'Max retries exceeded',
          attempt: 3,
          nextRetryAt: null,
          startedAt: null,
          completedAt: '2026-01-01T00:00:00Z',
          errorClass: 'permanent',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: { dead_letter: 1 } });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(screen.getAllByText(/Dead Letter/).length).toBeGreaterThan(0);
    });
  });

  it('renders cancelled status correctly and includes Cancelled in filter options', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-cancelled',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'cancelled',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: 'cancelled by user',
          attempt: 0,
          nextRetryAt: null,
          startedAt: null,
          completedAt: '2026-01-01T00:00:00Z',
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: { cancelled: 1 } });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      const badge = screen.getByText('Cancelled', { selector: '.badge' });
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveClass('badge-neutral');
    });
    expect(screen.getByRole('option', { name: 'Cancelled' })).toBeInTheDocument();
  });

  it('calls listAllExecutions and never listAgents (N+1 removed)', async () => {
    mockListAllExecutions.mockResolvedValue({ executions: [] });
    mockGetQueueStatus.mockResolvedValue({ running: false, byStatus: {} });
    render(<MemoryRouter><Executions /></MemoryRouter>);
    await waitFor(() => {
      expect(mockListAllExecutions).toHaveBeenCalledTimes(1);
    });
    expect(mockListAgents).not.toHaveBeenCalled();
    expect(mockListAgentExecutions).not.toHaveBeenCalled();
  });

  it('renders agent display names for known agents and falls back to raw ID for unknown agents', async () => {
    mockListAllAgents.mockResolvedValue({
      agents: [
        { id: 'agent-1', displayName: 'Treasury' },
        { id: 'agent-2', displayName: 'Payroll' },
      ],
      total: 2,
      truncated: false,
    });
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-1',
          ownerId: 'owner-a',
          agentId: 'agent-1',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'confirmed',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'exec-2',
          ownerId: 'owner-a',
          agentId: 'agent-2',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '20', destination: 'G...', reason: 'test' },
          status: 'confirmed',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        {
          id: 'exec-3',
          ownerId: 'owner-a',
          agentId: 'agent-unknown-9999',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '30', destination: 'G...', reason: 'test' },
          status: 'failed',
          policyDecision: null,
          simulationResult: null,
          txHash: null,
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      hasMore: false,
    });
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: {} });

    render(<MemoryRouter><Executions /></MemoryRouter>);

    expect(await screen.findByText('Treasury')).toBeInTheDocument();
    expect(screen.getByText('Payroll')).toBeInTheDocument();
    expect(screen.getByText('agent-unknown-9999')).toBeInTheDocument();
    expect(mockListAllAgents).toHaveBeenCalledTimes(1);
  });

  it('associates the Status label with the filter select and focuses it on label click (#320)', async () => {
    const user = userEvent.setup();
    const allRows = {
      executions: [
        {
          id: 'exec-1',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'confirmed',
          policyDecision: null,
          simulationResult: null,
          txHash: 'tx-hash-1',
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      hasMore: false,
    };
    // Status filtering is server-side (#269): the fake server filters by the status argument.
    mockListAllExecutions.mockImplementation(async (_limit: number, _offset: number, status?: string) => ({
      executions: status ? allRows.executions.filter((e) => e.status === status) : allRows.executions,
      hasMore: false,
    }));
    mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: { confirmed: 1 } });
    render(<MemoryRouter><Executions /></MemoryRouter>);

    const select = await screen.findByLabelText('Status:');
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('all');

    await user.click(screen.getByText('Status:'));
    expect(select).toHaveFocus();

    // Filtering behaviour is unchanged by the label association.
    await user.selectOptions(select, 'failed');
    expect(await screen.findByText('No executions match the selected filter.')).toBeInTheDocument();
    await user.selectOptions(select, 'confirmed');
    expect(await screen.findByText('exec-1'.slice(0, 8))).toBeInTheDocument();
  });

  it('displays server-wide queue.retrying count in the Retrying card', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [],
      hasMore: false,
    });
    mockGetQueueStatus.mockResolvedValue({
      running: true,
      byStatus: { failed: 5, queued: 2 },
      retrying: 3,
    });
    render(<MemoryRouter><Executions /></MemoryRouter>);

    await waitFor(() => {
      expect(screen.getByText('Retrying')).toBeInTheDocument();
    });
    const retryingCard = screen.getByText('Retrying').closest('.card')!;
    expect(retryingCard).toHaveTextContent('3');
  });

  it('renders executions list when queue status fails and shows inline error with retry', async () => {
    mockListAllExecutions.mockResolvedValue({
      executions: [
        {
          id: 'exec-primary-1',
          ownerId: 'owner-a',
          agentId: 'agent-a',
          approvalId: null,
          activityId: null,
          intent: { type: 'payment', asset: 'XLM', amount: '10', destination: 'G...', reason: 'test' },
          status: 'confirmed',
          policyDecision: null,
          simulationResult: null,
          txHash: 'tx-1',
          error: null,
          attempt: 1,
          nextRetryAt: null,
          startedAt: null,
          completedAt: null,
          errorClass: null,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
      hasMore: false,
    });
    mockGetQueueStatus.mockRejectedValue(new Error('Queue status unavailable'));

    render(<MemoryRouter><Executions /></MemoryRouter>);

    await waitFor(() => {
      expect(screen.getByText('exec-pri')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Queue status unavailable');
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  describe('server-side status filter (#269)', () => {
    type Row = { id: string; status: string; nextRetryAt: string | null; errorClass: string | null };

    function makeRow(id: string, status: string): Row & Record<string, unknown> {
      return {
        id,
        ownerId: 'owner-a',
        agentId: 'agent-a',
        approvalId: null,
        activityId: null,
        intent: { type: 'payment', asset: 'XLM', amount: '1', destination: 'G...', reason: 'test' },
        status,
        policyDecision: null,
        simulationResult: null,
        txHash: null,
        error: null,
        attempt: 0,
        nextRetryAt: null,
        startedAt: null,
        completedAt: null,
        errorClass: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };
    }

    // 130 executions, newest-first: rows 0-79 are confirmed (so the first unfiltered
    // page holds no failed rows at all), rows 80-129 plus 20 more are failed.
    const rows = [
      ...Array.from({ length: 80 }, (_, i) => makeRow(`conf-${String(i).padStart(3, '0')}`, 'confirmed')),
      ...Array.from({ length: 70 }, (_, i) => makeRow(`fail-${String(i).padStart(3, '0')}`, 'failed')),
    ];

    function fakeServer() {
      mockListAllExecutions.mockImplementation(async (limit = 50, offset = 0, status?: string) => {
        const set = status ? rows.filter((r) => r.status === status) : rows;
        return { executions: set.slice(offset, offset + limit), hasMore: offset + limit < set.length };
      });
      mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: {} });
    }

    function renderedIds(): string[] {
      return screen.getAllByRole('link')
        .map((a) => a.textContent ?? '')
        .filter((t) => t.startsWith('conf-') || t.startsWith('fail-'));
    }

    it('filtering to failed with more than 50 executions pages only through failed rows', async () => {
      const user = userEvent.setup();
      fakeServer();
      render(<MemoryRouter><Executions /></MemoryRouter>);
      const select = await screen.findByLabelText('Status:');

      await user.selectOptions(select, 'failed');
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());
      expect(mockListAllExecutions).toHaveBeenLastCalledWith(50, 0, 'failed');
      let ids = renderedIds();
      expect(ids).toHaveLength(50);
      expect(ids.every((id) => id.startsWith('fail-'))).toBe(true);

      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(renderedIds()).toHaveLength(70));
      expect(mockListAllExecutions).toHaveBeenLastCalledWith(50, 50, 'failed');
      ids = renderedIds();
      expect(ids.every((id) => id.startsWith('fail-'))).toBe(true);
      expect(new Set(ids).size).toBe(70);
      // hasMore reflects the filtered set: all 70 failed rows loaded, no more pages.
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('changing the filter resets pagination to the first page and counts the filtered set', async () => {
      const user = userEvent.setup();
      fakeServer();
      render(<MemoryRouter><Executions /></MemoryRouter>);
      const select = await screen.findByLabelText('Status:');

      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(screen.getByText('100 shown')).toBeInTheDocument());
      expect(mockListAllExecutions).toHaveBeenLastCalledWith(50, 50);

      await user.selectOptions(select, 'failed');
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());
      expect(mockListAllExecutions).toHaveBeenLastCalledWith(50, 0, 'failed');
      expect(renderedIds().every((id) => id.startsWith('fail-'))).toBe(true);

      await user.selectOptions(select, 'all');
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());
      expect(mockListAllExecutions).toHaveBeenLastCalledWith(50, 0);
      expect(renderedIds()[0]).toBe('conf-000');
    });

    it('the unfiltered view requests exactly (limit, offset) with no status, as before', async () => {
      const user = userEvent.setup();
      fakeServer();
      render(<MemoryRouter><Executions /></MemoryRouter>);
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());
      expect(mockListAllExecutions).toHaveBeenCalledTimes(1);
      expect(mockListAllExecutions.mock.calls[0]).toEqual([50, 0]);

      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(screen.getByText('100 shown')).toBeInTheDocument());
      expect(mockListAllExecutions.mock.calls[1]).toEqual([50, 50]);
    });

    it('does not filter in the browser: renders exactly what the server returns for the status', async () => {
      const user = userEvent.setup();
      mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: {} });
      mockListAllExecutions.mockImplementation(async (_l: number, _o: number, status?: string) => (
        status === 'failed'
          ? { executions: [makeRow('fail-xyz', 'failed')], hasMore: false }
          : { executions: [makeRow('conf-abc', 'confirmed')], hasMore: false }
      ));
      render(<MemoryRouter><Executions /></MemoryRouter>);
      const select = await screen.findByLabelText('Status:');
      await screen.findByText('conf-abc');

      await user.selectOptions(select, 'failed');
      expect(await screen.findByText('fail-xyz')).toBeInTheDocument();
      expect(screen.queryByText('conf-abc')).not.toBeInTheDocument();
    });

    it('drops a stale "Load more" response that resolves after the filter changed', async () => {
      const user = userEvent.setup();
      mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: {} });
      let resolveStale: (v: unknown) => void = () => {};
      mockListAllExecutions.mockImplementation((limit = 50, offset = 0, status?: string) => {
        if (!status && offset === 50) return new Promise((r) => { resolveStale = r; });
        const set = status ? rows.filter((r) => r.status === status) : rows;
        return Promise.resolve({ executions: set.slice(offset, offset + limit), hasMore: offset + limit < set.length });
      });
      render(<MemoryRouter><Executions /></MemoryRouter>);
      const select = await screen.findByLabelText('Status:');
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Load more' }));
      await user.selectOptions(select, 'failed');
      await waitFor(() => expect(screen.getByText('50 shown')).toBeInTheDocument());

      resolveStale({ executions: rows.slice(50, 100), hasMore: true });
      await new Promise((r) => setTimeout(r, 0));
      const ids = renderedIds();
      expect(ids).toHaveLength(50);
      expect(ids.every((id) => id.startsWith('fail-'))).toBe(true);
    });

    it('a failed filtered load shows an inline error and keeps the filter control', async () => {
      const user = userEvent.setup();
      mockGetQueueStatus.mockResolvedValue({ running: true, byStatus: {} });
      mockListAllExecutions.mockImplementation(async (_l: number, _o: number, status?: string) => {
        if (status === 'dead_letter') throw new Error('boom');
        return { executions: [makeRow('conf-abc', 'confirmed')], hasMore: false };
      });
      render(<MemoryRouter><Executions /></MemoryRouter>);
      const select = await screen.findByLabelText('Status:');
      await screen.findByText('conf-abc');

      await user.selectOptions(select, 'dead_letter');
      expect(await screen.findByText('Failed to load executions')).toBeInTheDocument();
      expect(screen.getByLabelText('Status:')).toHaveValue('dead_letter');

      await user.selectOptions(screen.getByLabelText('Status:'), 'all');
      expect(await screen.findByText('conf-abc')).toBeInTheDocument();
    });
  });
});
