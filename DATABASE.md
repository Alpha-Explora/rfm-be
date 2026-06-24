# RFM database setup

This backend uses Prisma migrations against PostgreSQL. Supabase is PostgreSQL, so the same migration files work locally and in Supabase.

## 1. Local database

Create a local Postgres database named `rfm`, then set:

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/rfm?schema=public"
```

Apply migrations:

```bash
npm run db:deploy
```

For local schema iteration, use:

```bash
npm run db:migrate
```

## 2. Supabase database

In Supabase, copy the Postgres connection string from Project Settings → Database.

Use the pooled or direct connection string as `DATABASE_URL`, for example:

```env
DATABASE_URL="postgresql://postgres:[PASSWORD]@[HOST]:5432/postgres?schema=public"
```

Then deploy the exact same migrations:

```bash
npm run db:deploy
```

## 3. What is persisted

- Clients and profile data
- Uploaded document metadata, storage keys, checksums, and versions
- Extracted document text
- Document chunks with source labels, PDF page numbers, spreadsheet sheet/row provenance, and confidence scores
- Conversations and messages
- Client-scoped memory snippets
- Orchestration runs
- Agent/backroom events
- Credit reports
- Manual review tasks

## 4. File storage

By default, file bytes are written to local disk:

```env
LOCAL_STORAGE_DIR=./storage/documents
```

For Supabase Storage, create a private bucket such as `rfm-documents`, then set:

```env
SUPABASE_URL="https://your-project.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="your-service-role-key"
SUPABASE_STORAGE_BUCKET="rfm-documents"
```

The database stores `Document.storageProvider`, `Document.storageKey`, `DocumentVersion`, checksums, extracted text, and chunks. The file bytes live in local disk or Supabase Storage.

## 5. Production notes

Keep the Supabase service-role key only on the backend. Do not expose it to the frontend.
