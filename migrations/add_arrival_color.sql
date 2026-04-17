-- Migration: Add color field to arrivals table for visual tracking
-- Date: 2026-03-10
ALTER TABLE arrivals ADD COLUMN IF NOT EXISTS color VARCHAR(7);
