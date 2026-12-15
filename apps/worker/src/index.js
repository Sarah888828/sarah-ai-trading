import { handleApiStatus } from './api/status.js';
import { handleApiAccount } from './api/account.js';
import { handleApiPositions, handleApiPositionsPost, handleApiPositionsDelete } from './api/positions.js';
import { handleApiTrades, handleApiTradesPost } from './api/trades.js';
import { handleApiStrategies } from './api/strategies.js';
import { handleApiBacktestRun, handleApiBacktestRunAll, handleApiBacktestStrategies } from './api/backtest.js';
import { handleApiLogs } from './api/logs.js';
import { handleApiSectorAnalysis } from './api/sector-analysis.js';
import { isAuthorized } from './auth.js';

const PRIVATE_READS = new Map([
  ['/api/account', handleApiAccount],
  ['/api/positions', handleApiPositions],
  ['/api/trades', handleApiTrades],
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    if (method === 'OPTIONS') return new Response(null, { headers: corsHeaders() });

    // Writes need the API token and get no wildcard CORS header; CORS is for GET only.
    if (method === 'POST' || method === 'DELETE') {
      if (!isAuthorized(request, env)) return jsonResponse({ error: 'Forbidden' }, 403);
      let res;
      if (path === '/api/positions' && method === 'POST') res = await handleApiPositionsPost(request, env, ctx);
      if (path === '/api/positions' && method === 'DELETE') res = await handleApiPositionsDelete(request, env, ctx);
      if (path === '/api/trades' && method === 'POST') res = await handleApiTradesPost(request, env, ctx);
      if (res) {
        res.headers.delete('Access-Control-Allow-Origin');
        return res;
      }
    }

    // The owner's holdings, trades and invested total: same token as the writes, and no CORS header,
    // so another site cannot read them from a visitor's browser.
    if (method === 'GET' && PRIVATE_READS.has(path)) {
      if (!isAuthorized(request, env)) return jsonResponse({ error: 'Forbidden' }, 403);
      const res = await PRIVATE_READS.get(path)(request, env, ctx);
      res.headers.delete('Access-Control-Allow-Origin');
      return res;
    }

    // API Routes
    if (path === '/api/status' && method === 'GET') return handleApiStatus(request, env, ctx);
    if (path === '/api/strategies' && method === 'GET') return handleApiStrategies(request, env, ctx);
    if (path === '/api/sector-analysis' && method === 'GET') return handleApiSectorAnalysis(request, env, ctx);
    if (path === '/api/backtest/run' && method === 'GET') return handleApiBacktestRun(request, env, ctx);
    if (path === '/api/backtest/run_all' && method === 'GET') return handleApiBacktestRunAll(request, env, ctx);
    if (path === '/api/backtest/strategies' && method === 'GET') return handleApiBacktestStrategies(request, env, ctx);
    if (path === '/api/logs' && method === 'GET') return handleApiLogs(request, env, ctx);

    // Serve the same dashboard when the Worker handles the root route.
    if ((path === '/' || path === '/index.html') && env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ error: 'Not found' }, 404);
  },
};

function jsonResponse(data, status) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function corsHeaders() {
  return {
    // Public sample routes only (status, strategies, backtest, sectors, logs); private reads send no CORS header.
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}