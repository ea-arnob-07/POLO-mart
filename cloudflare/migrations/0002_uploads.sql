CREATE TABLE uploads (
  filename TEXT PRIMARY KEY,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  data BLOB NOT NULL CHECK (length(data) <= 1500000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
