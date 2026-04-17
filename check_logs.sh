#!/bin/bash
# Script pour vérifier les logs Docker de NITEK

echo "=== Vérification des conteneurs Docker ==="
docker ps -a | grep nitek

echo ""
echo "=== Logs récents du conteneur nitek_app ==="
docker logs nitek_app --tail=100 2>&1

echo ""
echo "=== Vérification des erreurs dans les logs ==="
docker logs nitek_app 2>&1 | grep -i "error\|exception\|traceback\|failed" | tail -20
