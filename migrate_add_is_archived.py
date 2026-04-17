#!/usr/bin/env python3
"""
Migration pour ajouter la colonne is_archived à la table products
"""
import os
import sys
import sqlite3

# Configuration
DB_PATH = "/opt/nitek/data/app.db"

def migrate():
    """Ajoute la colonne is_archived à la table products si elle n'existe pas"""
    
    if not os.path.exists(DB_PATH):
        print(f"❌ Base de données non trouvée: {DB_PATH}")
        sys.exit(1)
    
    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()
    
    try:
        # Vérifier si la colonne existe déjà
        cursor.execute("PRAGMA table_info(products)")
        columns = [col[1] for col in cursor.fetchall()]
        
        if 'is_archived' in columns:
            print("✅ La colonne 'is_archived' existe déjà dans la table products")
        else:
            # Ajouter la colonne
            cursor.execute("ALTER TABLE products ADD COLUMN is_archived BOOLEAN DEFAULT 0")
            conn.commit()
            print("✅ Colonne 'is_archived' ajoutée avec succès à la table products")
            
            # Mettre à jour les enregistrements existants
            cursor.execute("UPDATE products SET is_archived = 0 WHERE is_archived IS NULL")
            conn.commit()
            print("✅ Valeurs par défaut mises à jour pour les produits existants")
        
        # Vérifier le résultat
        cursor.execute("PRAGMA table_info(products)")
        columns = cursor.fetchall()
        print(f"\n📋 Structure actuelle de la table products:")
        for col in columns:
            print(f"  - {col[1]} ({col[2]}) {'NULL' if col[3] == 0 else 'NOT NULL'}")
            
    except Exception as e:
        print(f"❌ Erreur lors de la migration: {e}")
        conn.rollback()
        sys.exit(1)
    finally:
        conn.close()

if __name__ == "__main__":
    migrate()
