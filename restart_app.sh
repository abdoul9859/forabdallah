#!/bin/bash
# Script pour reconstruire et redémarrer l'application NITEK

echo "=== Arrêt du conteneur existant ==="
cd /opt/nitek
docker-compose down

echo ""
echo "=== Reconstruction de l'image avec les nouvelles dépendances ==="
docker-compose build --no-cache

echo ""
echo "=== Démarrage de l'application ==="
docker-compose up -d

echo ""
echo "=== Vérification des logs ==="
sleep 3
docker logs nitek_app --tail=50

echo ""
echo "=== Statut du conteneur ==="
docker ps | grep nitek
