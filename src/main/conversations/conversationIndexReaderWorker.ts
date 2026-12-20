import { Worker } from "node:worker_threads";
import type {
  ConversationDetail,
  ConversationListInput,
  ConversationListResult,
  ConversationReadInput,
  ConversationSearchInput,
  ConversationSummary
} from "../../shared/types";

interface ConversationIndexListInput extends ConversationListInput {
  facetAgentIds?: string[];
}

interface ConversationIndexSearchInput extends ConversationSearchInput {
  agentIds?: string[];
}

type WorkerRequest =
  | { type: "skillCalls"; sources: string[] }
  | {
      type: "list";
      input: ConversationIndexListInput;
    }
  | {
      type: "search";
      input: ConversationIndexSearchInput;
    }
  | {
      type: "read";
      conversationId: string;
      input: ConversationReadInput;
    };

const workerSource = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");

const visibleColumnNames = [
  "origin_json",
  "id",
  "agent_id",
  "agent_name",
  "record_id",
  "source_id",
  "source_version",
  "source_locator",
  "source_runtime_home",
  "provider_session_kind",
  "provider_resume_locator",
  "title",
  "snippet",
  "workspace_path",
  "created_at",
  "updated_at",
  "message_count",
  "size_bytes",
  "detail_state",
  "archived"
];
const visibleColumns = visibleColumnNames
  .map((column) => "c." + column + " AS " + column)
  .join(", ");

const summaryFromRow = (row) => ({
  origin: row.origin_json ? JSON.parse(row.origin_json) : undefined,
  id: row.id,
  agentId: row.agent_id,
  agentName: row.agent_name,
  sourceId: row.source_id,
  title: row.title,
  snippet: row.snippet,
  workspacePath: row.workspace_path || undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  messageCount: Number(row.message_count),
  sizeBytes: row.size_bytes === null || row.size_bytes === undefined
    ? undefined
    : Number(row.size_bytes),
  matchSnippet: row.match_snippet || undefined,
  detailState: row.detail_state,
  archived: Number(row.archived) === 1 || undefined
});

const placeholders = (values) => values.map(() => "?").join(", ");
const escapeLike = (value) => value
  .replace(/\\/g, "\\\\")
  .replace(/%/g, "\\%")
  .replace(/_/g, "\\_");

const openDatabase = (path) => {
  const database = new DatabaseSync(path, { readOnly: true });
  database.exec("PRAGMA query_only = ON");
  return database;
};

const database = openDatabase(workerData.dbPath);
const hasSearchIndex = Boolean(database.prepare(
  "SELECT name FROM sqlite_master " +
  "WHERE type = 'table' AND name = 'conversation_search'"
).get());

const cleanSnippet = (value) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > 180 ? text.slice(0, 177).trimEnd() + "…" : text;
};

const fallbackSnippet = (value, query) => {
  const text = String(value || "");
  const matchAt = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (matchAt < 0) return undefined;
  const start = Math.max(0, matchAt - 64);
  const end = Math.min(text.length, matchAt + query.length + 96);
  const excerpt = cleanSnippet(text.slice(start, end));
  return (start > 0 ? "… " : "") + excerpt + (end < text.length ? " …" : "");
};

const ftsPhrase = (value) => '"' + value.replace(/"/g, '""') + '"';

const createSearchContext = (input) => {
  const conditions = [];
  const parameters = [];
  const query = String(input.query || "").trim().slice(0, 500);
  const usesFts = Boolean(
    query && !input.includeTools &&
    hasSearchIndex &&
    Array.from(query).length >= 3
  );
  const from = usesFts
    ? "FROM conversations AS c " +
      "JOIN conversation_search ON conversation_search.conversation_id = c.id"
    : "FROM conversations AS c";
  if (query) {
    if (usesFts) {
      conditions.push("conversation_search MATCH ?");
      parameters.push(ftsPhrase(query));
    } else {
      conditions.push((input.includeTools ? "(c.search_text || char(10) || c.tool_text)" : "c.search_text") + " LIKE ? ESCAPE '\\'");
      parameters.push("%" + escapeLike(query) + "%");
    }
  }
  if (input.historyDeviceId) {
    conditions.push("json_extract(c.origin_json, '$.deviceId') = ?");
    parameters.push(input.historyDeviceId);
  }
  const agentIds = [...new Set(input.agentIds || [])].filter(Boolean);
  if (input.historySourceIds) {
    const sourceIds = [...new Set(input.historySourceIds)];
    conditions.push(sourceIds.length ? "c.history_source IN (" + placeholders(sourceIds) + ")" : "0");
    parameters.push(...sourceIds);
  }
  if (agentIds.length > 0) {
    conditions.push("c.agent_id IN (" + placeholders(agentIds) + ")");
    parameters.push(...agentIds);
  }
  const workspacePaths = [...new Set(input.workspacePaths || [])].filter(Boolean);
  if (input.updatedAfter && Number.isFinite(Date.parse(input.updatedAfter))) {
    conditions.push("c.updated_at >= ?"); parameters.push(new Date(input.updatedAfter).toISOString());
  }
  if (workspacePaths.length > 0) {
    conditions.push("c.workspace_path IN (" + placeholders(workspacePaths) + ")");
    parameters.push(...workspacePaths);
  }
  return {
    query,
    usesFts,
    from,
    where: conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "",
    parameters,
    agentIds
  };
};

const selectRows = (input, maximumLimit) => {
  const context = createSearchContext(input);
  const limit = Math.max(
    1,
    Math.min(maximumLimit, Math.trunc(input.limit || Math.min(200, maximumLimit)))
  );
  const offset = Math.max(0, Math.trunc(input.offset || 0));
  const titleRank = context.query
    ? "CASE " +
      "WHEN c.title = ? COLLATE NOCASE THEN 0 " +
      "WHEN c.title LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 1 " +
      "WHEN c.title LIKE ? ESCAPE '\\' COLLATE NOCASE THEN 2 " +
      "ELSE 3 END"
    : "0";
  const titleRankParameters = context.query
    ? [
        context.query,
        escapeLike(context.query) + "%",
        "%" + escapeLike(context.query) + "%"
      ]
    : [];
  const matchSnippet = !context.query
    ? "NULL"
    : context.usesFts
      ? "snippet(conversation_search, -1, '', '', ' … ', 24)"
      : "NULL";
  const matchSource = context.query && !context.usesFts
    ? (input.includeTools ? ", (c.search_text || char(10) || c.tool_text) AS match_source" : ", c.search_text AS match_source")
    : "";
  const relevance = context.usesFts
    ? "bm25(conversation_search, 0.0, 8.0, 4.0, 2.0, 1.0)"
    : "0";
  const orderBy = input.sort === "size-desc"
    ? "c.size_bytes IS NULL ASC, c.size_bytes DESC, c.updated_at DESC, c.id ASC"
    : input.sort === "messages-desc"
      ? "c.message_count DESC, c.updated_at DESC, c.id ASC"
      : input.sort === "last-active-desc"
        ? "c.updated_at DESC, c.id ASC"
      : "title_rank ASC, relevance ASC, c.updated_at DESC, c.id ASC";
  const rows = database.prepare(
    "SELECT " + visibleColumns + ", " + matchSnippet + " AS match_snippet" +
    matchSource + ", " + titleRank + " AS title_rank, " +
    relevance + " AS relevance " +
    context.from + " " + context.where +
    " ORDER BY " + orderBy + " " +
    "LIMIT ? OFFSET ?"
  ).all(
    ...titleRankParameters,
    ...context.parameters,
    limit,
    offset
  );
  return {
    context,
    rows: rows.map((row) => ({
      ...row,
      match_snippet: cleanSnippet(
        row.match_snippet ||
        (context.query ? fallbackSnippet(row.match_source, context.query) : "")
      ) || null
    }))
  };
};

const list = (input) => {
  const { context, rows } = selectRows(input, 500);
  const aggregate = database.prepare(
    "SELECT count(*) AS count, " +
    "COALESCE(sum(c.size_bytes), 0) AS total_size_bytes " +
    context.from + " " + context.where
  ).get(...context.parameters);
  const total = Number(aggregate.count);
  const totalSizeBytes = Number(aggregate.total_size_bytes);

  const workspaceConditions = ["workspace_path IS NOT NULL", "workspace_path <> ''"];
  const workspaceParameters = [];
  if (input.historyDeviceId) {
    workspaceConditions.push("json_extract(origin_json, '$.deviceId') = ?");
    workspaceParameters.push(input.historyDeviceId);
  }
  if (input.historySourceIds) {
    workspaceConditions.push(input.historySourceIds.length ? "history_source IN (" + placeholders(input.historySourceIds) + ")" : "0");
    workspaceParameters.push(...input.historySourceIds);
  }
  if (context.agentIds.length > 0) {
    workspaceConditions.push("agent_id IN (" + placeholders(context.agentIds) + ")");
    workspaceParameters.push(...context.agentIds);
  }
  const localActivity = input.localActivity ? database.prepare(
    "SELECT workspace_path AS path, MAX(updated_at) AS updatedAt FROM conversations WHERE " +
    workspaceConditions.join(" AND ") + " AND json_extract(origin_json, '$.deviceId') = 'local' GROUP BY workspace_path"
  ).all(...workspaceParameters) : undefined;
  const availableWorkspacePaths = database.prepare(
    "SELECT DISTINCT workspace_path FROM conversations WHERE " +
    workspaceConditions.join(" AND ") +
    " ORDER BY workspace_path COLLATE NOCASE ASC"
  ).all(...workspaceParameters).map((row) => row.workspace_path);

  const facetAgentIds = [...new Set(input.facetAgentIds || context.agentIds)].filter(Boolean);
  const agentCountConditions = [];
  const agentCountParameters = [];
  if (facetAgentIds.length) { agentCountConditions.push("agent_id IN (" + placeholders(facetAgentIds) + ")"); agentCountParameters.push(...facetAgentIds); }
  if (input.historySourceIds) { agentCountConditions.push(input.historySourceIds.length ? "history_source IN (" + placeholders(input.historySourceIds) + ")" : "0"); agentCountParameters.push(...input.historySourceIds); }
  if (input.historyDeviceId) {
    agentCountConditions.push("json_extract(origin_json, '$.deviceId') = ?");
    agentCountParameters.push(input.historyDeviceId);
  }
  if (input.workspacePaths?.length) {
    agentCountConditions.push("workspace_path IN (" + placeholders(input.workspacePaths) + ")");
    agentCountParameters.push(...input.workspacePaths);
  }
  const agentCountWhere = agentCountConditions.length ? "WHERE " + agentCountConditions.join(" AND ") : "";
  const agentCounts = Object.fromEntries(
    database.prepare(
      "SELECT agent_id, count(*) AS count FROM conversations " +
      agentCountWhere + " GROUP BY agent_id"
    ).all(...agentCountParameters).map((row) => [row.agent_id, Number(row.count)])
  );

  return {
    items: rows.map(summaryFromRow),
    total,
    totalSizeBytes,
    workspacePaths: availableWorkspacePaths,
    ...(localActivity ? { localActivity } : {}),
    agentCounts
  };
};

const search = (input) => {
  const query = String(input.query || "").trim();
  if (!query) return [];
  return selectRows({ ...input, offset: 0 }, 20).rows.map(summaryFromRow);
};

const read = (id, input) => {
    const row = database.prepare(
      "SELECT " + visibleColumns + ", c.tool_text FROM conversations AS c WHERE c.id = ?"
    ).get(id);
    if (!row) throw new Error("Conversation is no longer available in the local index");
    const messageCount = Number(row.message_count);
    const requestedLimit = input.limit === undefined
      ? -1
      : Math.max(1, Math.min(500, Math.trunc(input.limit)));
    const query = String(input.query || "").trim().slice(0, 500);
    const matchedMessage = query
      ? database.prepare(
          "SELECT ordinal, id FROM conversation_messages " +
          "WHERE conversation_id = ? AND instr(lower(text), lower(?)) > 0 " +
          "ORDER BY ordinal ASC LIMIT 1"
        ).get(id, query)
      : undefined;
    const requestedOffset = matchedMessage && requestedLimit > 0
      ? Math.max(
          0,
          Math.min(
            Math.max(0, messageCount - requestedLimit),
            Number(matchedMessage.ordinal) - Math.floor(requestedLimit / 2)
          )
        )
      : input.tail && requestedLimit > 0
        ? Math.max(0, messageCount - requestedLimit)
        : Math.max(0, Math.trunc(input.offset || 0));
    const messages = database.prepare(
      "SELECT id, role, text, created_at FROM conversation_messages " +
      "WHERE conversation_id = ? ORDER BY ordinal ASC LIMIT ? OFFSET ?"
    ).all(id, requestedLimit, requestedOffset);
  return {
      ...summaryFromRow(row),
      toolText: row.tool_text || undefined,
      loadedMessageOffset: requestedOffset,
      matchedMessageId: matchedMessage?.id,
      messages: messages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        createdAt: message.created_at || undefined
      }))
    };
};

// Only structured Skill invocations count. Mentions and tool output are not calls.
const skillCalls = sources => {
  if (!sources.length) return null;
  const since = new Date(Date.now() - 90 * 86400000).toISOString();
  const found = new Set();
  const deadline = Date.now() + 4000;
  const rows = database.prepare("SELECT tool_text FROM conversations WHERE history_source IN (" +
    placeholders(sources) + ") AND updated_at >= ? AND tool_text <> ''");
  for (const row of rows.iterate(...sources, since)) {
    if (Date.now() > deadline || row.tool_text.length > 16000000) return null;
    for (const line of row.tool_text.split("\n")) {
      if (!/skill/i.test(line)) continue;
      try {
        const call = JSON.parse(line);
        const name = call.type === "tool_use" && call.name === "Skill" ? call.input?.skill :
          call.type === "tool" && call.tool === "skill" ? call.state?.input?.name :
          call.type === "function_call" && call.name === "Skill" ? JSON.parse(call.arguments).skill : undefined;
        if (typeof name === "string" && name && name.length <= 256) found.add(name);
      } catch { /* A malformed block cannot establish a call. */ }
    }
  }
  return found.size ? [...found] : null;
};

parentPort.on("message", (request) => {
  try {
    const value = request.type === "skillCalls" ? skillCalls(request.sources) : request.type === "list"
      ? list(request.input)
      : request.type === "search"
        ? search(request.input)
        : read(request.conversationId, request.input);
    parentPort.postMessage({ requestId: request.requestId, ok: true, value });
  } catch (error) {
    parentPort.postMessage({
      requestId: request.requestId,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
`;

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: ReturnType<typeof setTimeout>;
}

export interface ConversationIndexReader {
  skillCalls(sources: string[]): Promise<string[] | null>;
  list(input: ConversationIndexListInput): Promise<ConversationListResult>;
  search(input: ConversationIndexSearchInput): Promise<ConversationSummary[]>;
  read(id: string, input: ConversationReadInput): Promise<ConversationDetail>;
  close(): void;
}

export const createConversationIndexReader = (
  dbPath: string
): ConversationIndexReader => {
  const worker = new Worker(workerSource, {
    eval: true,
    workerData: { dbPath }
  });
  worker.unref();
  const pending = new Map<number, PendingRequest>();
  let nextRequestId = 1;
  let closed = false;
  let terminalError: Error | undefined;

  const failPending = (error: Error) => {
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    pending.clear();
  };

  worker.on("message", (result: {
    requestId: number;
    ok: boolean;
    value?: unknown;
    error?: string;
  }) => {
    const request = pending.get(result.requestId);
    if (!request) return;
    pending.delete(result.requestId);
    clearTimeout(request.timeout);
    if (result.ok) request.resolve(result.value);
    else request.reject(new Error(result.error || "Conversation index read failed"));
  });
  worker.on("error", (error) => {
    terminalError = error instanceof Error ? error : new Error(String(error));
    failPending(terminalError);
  });
  worker.on("exit", (code) => {
    if (!closed) {
      terminalError = new Error(`Conversation index worker exited with code ${code}`);
      failPending(terminalError);
    }
  });

  const request = <T>(input: WorkerRequest): Promise<T> => {
    if (closed) return Promise.reject(new Error("Conversation index is closed"));
    if (terminalError) return Promise.reject(terminalError);
    const requestId = nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        terminalError = new Error("Conversation index read timed out");
        void worker.terminate();
        failPending(terminalError);
      }, 15_000);
      pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout
      });
      worker.postMessage({ ...input, requestId });
    });
  };

  return {
    skillCalls: sources => request<string[] | null>({ type: "skillCalls", sources }),
    list: (input) => request<ConversationListResult>({ type: "list", input }),
    search: (input) => request<ConversationSummary[]>({ type: "search", input }),
    read: (id, input) => request<ConversationDetail>({
      type: "read",
      conversationId: id,
      input
    }),
    close: () => {
      if (closed) return;
      closed = true;
      failPending(new Error("Conversation index is closed"));
      void worker.terminate();
    }
  };
};
