-- Migration: Ajout de la table form_drafts pour le système de brouillons
-- Date: 2026-01-12
-- Description: Permet aux utilisateurs de sauvegarder l'état de leurs formulaires

-- Créer la table form_drafts
CREATE TABLE IF NOT EXISTS form_drafts (
    draft_id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    form_type VARCHAR(50) NOT NULL,
    draft_name VARCHAR(255) NOT NULL,
    form_data TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    -- Contraintes
    CONSTRAINT fk_form_drafts_user 
        FOREIGN KEY (user_id) 
        REFERENCES users(user_id) 
        ON DELETE CASCADE
);

-- Index pour améliorer les performances
CREATE INDEX IF NOT EXISTS ix_form_drafts_draft_id ON form_drafts(draft_id);
CREATE INDEX IF NOT EXISTS ix_form_drafts_user_id ON form_drafts(user_id);
CREATE INDEX IF NOT EXISTS ix_form_drafts_form_type ON form_drafts(form_type);
CREATE INDEX IF NOT EXISTS ix_form_drafts_user_type ON form_drafts(user_id, form_type);

-- Commentaires
COMMENT ON TABLE form_drafts IS 'Stocke les brouillons de formulaires pour permettre aux utilisateurs de reprendre leur travail plus tard';
COMMENT ON COLUMN form_drafts.draft_id IS 'Identifiant unique du brouillon';
COMMENT ON COLUMN form_drafts.user_id IS 'Identifiant de l''utilisateur propriétaire du brouillon';
COMMENT ON COLUMN form_drafts.form_type IS 'Type de formulaire (invoice, product, client, quotation, etc.)';
COMMENT ON COLUMN form_drafts.draft_name IS 'Nom descriptif donné par l''utilisateur au brouillon';
COMMENT ON COLUMN form_drafts.form_data IS 'Données du formulaire au format JSON';
COMMENT ON COLUMN form_drafts.created_at IS 'Date et heure de création du brouillon';
COMMENT ON COLUMN form_drafts.updated_at IS 'Date et heure de dernière modification du brouillon';

-- Fonction pour mettre à jour automatiquement updated_at
CREATE OR REPLACE FUNCTION update_form_drafts_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger pour mettre à jour updated_at automatiquement
DROP TRIGGER IF EXISTS trigger_update_form_drafts_updated_at ON form_drafts;
CREATE TRIGGER trigger_update_form_drafts_updated_at
    BEFORE UPDATE ON form_drafts
    FOR EACH ROW
    EXECUTE FUNCTION update_form_drafts_updated_at();

-- Vérification
SELECT 
    'Table form_drafts créée avec succès' AS message,
    COUNT(*) AS nombre_brouillons
FROM form_drafts;
