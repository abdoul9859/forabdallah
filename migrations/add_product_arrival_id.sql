-- Migration: Add arrival_id field to products table for non-variant product arrival linking
-- Date: 2026-03-12
ALTER TABLE products ADD COLUMN IF NOT EXISTS arrival_id INTEGER REFERENCES arrivals(arrival_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_products_arrival_id ON products(arrival_id);
