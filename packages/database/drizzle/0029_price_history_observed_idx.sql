-- The change list on the home page and /changes reads the last days of every offer.
-- With only (offer_id, observed_at) indexed, that read scanned the whole table.
CREATE INDEX "offer_price_history_observed_idx" ON "offer_price_history" USING btree ("observed_at");