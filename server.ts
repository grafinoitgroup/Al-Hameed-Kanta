import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const DB_FILE = path.resolve(DATA_DIR, 'kanta-db.json');

interface ServerStore {
  tickets: Record<string, unknown>[];
  pendingVehicles: Record<string, unknown>[];
  auditLogs: Record<string, unknown>[];
  settings: Record<string, unknown> | null;
  lastSyncedAt: string | null;
}

function readStore(): ServerStore {
  try {
    if (!fs.existsSync(DB_FILE)) {
      return {
        tickets: [],
        pendingVehicles: [],
        auditLogs: [],
        settings: null,
        lastSyncedAt: null,
      };
    }
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<ServerStore>;
    return {
      tickets: Array.isArray(parsed.tickets) ? parsed.tickets : [],
      pendingVehicles: Array.isArray(parsed.pendingVehicles) ? parsed.pendingVehicles : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : null,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
    };
  } catch {
    return {
      tickets: [],
      pendingVehicles: [],
      auditLogs: [],
      settings: null,
      lastSyncedAt: null,
    };
  }
}

function writeStore(store: ServerStore): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(store, null, 2), 'utf-8');
}

function mergeById(
  existing: Record<string, unknown>[],
  incoming: Record<string, unknown>[]
): Record<string, unknown>[] {
  const map = new Map<string, Record<string, unknown>>();
  for (const item of existing) {
    if (typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }
  for (const item of incoming) {
    if (typeof item.id === 'string') {
      map.set(item.id, { ...item, syncStatus: 'synced' });
    }
  }
  return Array.from(map.values());
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'al-hameed-kanta-sync', timestamp: new Date().toISOString() });
  });

  app.get('/api/state', (_req, res) => {
    const store = readStore();
    res.json(store);
  });

  app.post('/api/sync', (req, res) => {
    const body = req.body as {
      tickets?: unknown;
      pendingVehicles?: unknown;
      auditLogs?: unknown;
      settings?: unknown;
      replaceAll?: boolean;
    };

    const current = readStore();
    const now = new Date().toISOString();

    const incomingTickets = Array.isArray(body.tickets)
      ? (body.tickets as Record<string, unknown>[])
      : [];
    const incomingPending = Array.isArray(body.pendingVehicles)
      ? (body.pendingVehicles as Record<string, unknown>[])
      : [];
    const incomingLogs = Array.isArray(body.auditLogs)
      ? (body.auditLogs as Record<string, unknown>[])
      : [];

    const nextStore: ServerStore = {
      tickets: body.replaceAll
        ? incomingTickets.map((t) => ({ ...t, syncStatus: 'synced' }))
        : mergeById(current.tickets, incomingTickets),
      pendingVehicles: body.replaceAll
        ? incomingPending.map((p) => ({ ...p, syncStatus: 'synced' }))
        : incomingPending.map((p) => ({ ...p, syncStatus: 'synced' })),
      auditLogs: body.replaceAll
        ? incomingLogs.map((l) => ({ ...l, syncStatus: 'synced' }))
        : mergeById(current.auditLogs, incomingLogs),
      settings:
        body.settings && typeof body.settings === 'object'
          ? (body.settings as Record<string, unknown>)
          : current.settings,
      lastSyncedAt: now,
    };

    writeStore(nextStore);

    res.json({
      ok: true,
      syncedAt: now,
      counts: {
        tickets: nextStore.tickets.length,
        pendingVehicles: nextStore.pendingVehicles.length,
        auditLogs: nextStore.auditLogs.length,
      },
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Al-Hameed Kanta server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
