import { env } from "cloudflare:workers";
import { getAppUser } from "../../../../lib/app-user";
import { recordAuditLog } from "../../../../lib/audit-log";

type SchemaRow = {
  name: string;
  sql: string | null;
};

const PAGE_SIZE = 1_000;
const INTERNAL_TABLES = new Set(["d1_migrations"]);

function isApplicationTable(name: string) {
  return Boolean(name)
    && !name.startsWith("sqlite_")
    && !name.startsWith("_cf_")
    && !INTERNAL_TABLES.has(name);
}

function quoteIdentifier(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function exportFileName(exportedAt: string) {
  const stamp = exportedAt.replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
  return `SS_POS_Full_DB_Backup_${stamp}_UTC.json`;
}

export async function GET() {
  const user = await getAppUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json({ error: "Admin သာ Full Database Backup ထုတ်နိုင်ပါသည်" }, { status: 403 });
  }
  if (!env.DB) return Response.json({ error: "Database binding is unavailable" }, { status: 503 });
  const database = env.DB;

  try {
    const exportedAt = new Date().toISOString();
    await recordAuditLog(user, {
      action: "full_database_export_requested",
      entityType: "system",
      summary: `Full Database Backup export requested by ${user.displayName}`,
    });

    const schemaResult = await database.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).all<SchemaRow>();
    // D1 exposes Cloudflare-owned tables such as `_cf_KV` through sqlite_master,
    // but production correctly rejects reading their protected columns. A backup
    // contains only Syntax Studio POS application tables and never platform internals.
    const schema = (schemaResult.results || []).filter((row) => isApplicationTable(row.name));
    const backupHeader = {
      format: "nawaratt-full-db-backup",
      formatVersion: 1,
      exportedAt,
      timezone: "Asia/Yangon",
      exportedBy: { email: user.email, displayName: user.displayName, role: user.role },
      database: "Cloudflare D1 / SQLite",
      schema: schema.map((table) => ({ table: table.name, createSql: table.sql || "" })),
    };
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let totalRows = 0;
        try {
          const header = JSON.stringify(backupHeader);
          controller.enqueue(encoder.encode(`${header.slice(0, -1)},\"tables\":{`));
          for (let tableIndex = 0; tableIndex < schema.length; tableIndex += 1) {
            const table = schema[tableIndex];
            if (tableIndex > 0) controller.enqueue(encoder.encode(","));
            controller.enqueue(encoder.encode(`${JSON.stringify(table.name)}:{\"rows\":[`));
            let offset = 0;
            let rowCount = 0;
            let firstRow = true;
            while (true) {
              const page = await database.prepare(
                `SELECT * FROM ${quoteIdentifier(table.name)} LIMIT ? OFFSET ?`,
              ).bind(PAGE_SIZE, offset).all<Record<string, unknown>>();
              const pageRows = page.results || [];
              if (pageRows.length) {
                const chunk = pageRows.map((row) => JSON.stringify(row)).join(",");
                controller.enqueue(encoder.encode(`${firstRow ? "" : ","}${chunk}`));
                firstRow = false;
                rowCount += pageRows.length;
                offset += pageRows.length;
              }
              if (pageRows.length < PAGE_SIZE) break;
            }
            totalRows += rowCount;
            controller.enqueue(encoder.encode(`],\"rowCount\":${rowCount}}`));
          }
          controller.enqueue(encoder.encode(`},\"summary\":{\"tableCount\":${schema.length},\"totalRows\":${totalRows}}}`));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${exportFileName(exportedAt)}"`,
        "cache-control": "private, no-store, max-age=0",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Database export failed";
    return Response.json({ error: message }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
