# Guide d'utilisation du système de brouillons

## Vue d'ensemble

Le système de brouillons permet aux utilisateurs de sauvegarder l'état actuel d'un formulaire pour le reprendre plus tard. Cette fonctionnalité est disponible pour tous les formulaires principaux de l'application.

## Architecture

### Backend

#### Modèle de données (`app/database.py`)
```python
class FormDraft(Base):
    __tablename__ = "form_drafts"
    
    draft_id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.user_id", ondelete="CASCADE"))
    form_type = Column(String(50), nullable=False)  # invoice, product, client, etc.
    draft_name = Column(String(255), nullable=False)
    form_data = Column(Text, nullable=False)  # JSON
    created_at = Column(DateTime, default=func.now())
    updated_at = Column(DateTime, default=func.now(), onupdate=func.now())
```

#### API Endpoints (`app/routers/form_drafts.py`)
- `POST /api/form-drafts/` - Créer un brouillon
- `GET /api/form-drafts/` - Lister les brouillons (avec filtre par type)
- `GET /api/form-drafts/{draft_id}` - Récupérer un brouillon
- `PUT /api/form-drafts/{draft_id}` - Mettre à jour un brouillon
- `DELETE /api/form-drafts/{draft_id}` - Supprimer un brouillon

### Frontend

#### Module JavaScript (`static/js/form_drafts.js`)
- `FormDraftManager` - Classe pour gérer les brouillons
- `addDraftButtons()` - Fonction pour ajouter les boutons à un formulaire

## Utilisation

### Pour l'utilisateur final

1. **Sauvegarder un brouillon**
   - Remplir le formulaire
   - Cliquer sur le bouton "Brouillon"
   - Entrer un nom descriptif
   - Confirmer

2. **Charger un brouillon**
   - Cliquer sur l'icône de dossier à côté du bouton "Brouillon"
   - Sélectionner le brouillon dans la liste
   - Confirmer le chargement

3. **Supprimer un brouillon**
   - Ouvrir la liste des brouillons
   - Cliquer sur l'icône de corbeille
   - Confirmer la suppression

### Pour les développeurs

#### Intégrer le système à un nouveau formulaire

1. **Ajouter le script dans le template HTML**
```html
{% block extra_scripts %}
<script src="/static/js/form_drafts.js?v={{ ASSET_VERSION }}"></script>
<script src="/static/js/votre_formulaire.js?v={{ ASSET_VERSION }}"></script>
{% endblock %}
```

2. **Ajouter un conteneur pour les boutons dans le modal**
```html
<div class="modal-footer justify-content-between">
    <div id="votreFormDraftButtons"></div>
    <div>
        <!-- Vos boutons existants -->
    </div>
</div>
```

3. **Créer les fonctions de sérialisation dans votre JS**
```javascript
// Récupérer les données du formulaire
function getVotreFormData() {
    return {
        champ1: document.getElementById('champ1')?.value || '',
        champ2: document.getElementById('champ2')?.value || '',
        // ... tous vos champs
    };
}

// Remplir le formulaire avec les données
function setVotreFormData(formData) {
    if (formData.champ1) {
        document.getElementById('champ1').value = formData.champ1;
    }
    if (formData.champ2) {
        document.getElementById('champ2').value = formData.champ2;
    }
    // ... tous vos champs
}
```

4. **Initialiser le système**
```javascript
function initVotreFormDrafts() {
    if (typeof addDraftButtons === 'function') {
        addDraftButtons(
            'votre_form_type',  // Type unique pour ce formulaire
            '#votreFormDraftButtons',  // Sélecteur du conteneur
            getVotreFormData,  // Fonction de récupération
            setVotreFormData   // Fonction de remplissage
        );
    }
}

// Initialiser quand le modal s'ouvre
document.addEventListener('DOMContentLoaded', function() {
    const modal = document.getElementById('votreModal');
    if (modal) {
        modal.addEventListener('shown.bs.modal', function() {
            if (!document.getElementById('saveDraftBtn')) {
                initVotreFormDrafts();
            }
        });
    }
});
```

## Exemple complet : Formulaire de facture

### Template HTML (`templates/invoices.html`)
```html
<div class="modal-footer justify-content-between">
    <div id="invoiceDraftButtons"></div>
    <div>
        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Annuler</button>
        <button type="button" class="btn btn-primary" onclick="saveInvoice('SENT')">
            <i class="bi bi-check-circle me-2"></i>Valider
        </button>
    </div>
</div>
```

### JavaScript (`static/js/invoices.js`)
```javascript
function getInvoiceFormData() {
    return {
        client_id: document.getElementById('clientSelect')?.value || '',
        client_name: document.getElementById('clientSearch')?.value || '',
        invoice_date: document.getElementById('invoiceDate')?.value || '',
        due_date: document.getElementById('dueDate')?.value || '',
        payment_method: document.getElementById('invoicePaymentMethod')?.value || '',
        show_tax: document.getElementById('showTaxSwitch')?.checked || false,
        tax_rate: document.getElementById('taxRateInput')?.value || '18',
        notes: document.getElementById('invoiceNotes')?.value || '',
        items: invoiceItems || [],
        payment_now: {
            enabled: document.getElementById('paymentNowSwitch')?.checked || false,
            amount: document.getElementById('paymentNowAmount')?.value || '',
            method: document.getElementById('paymentNowMethod')?.value || '',
            reference: document.getElementById('paymentNowRef')?.value || ''
        }
    };
}

function setInvoiceFormData(formData) {
    // Client
    if (formData.client_id) {
        document.getElementById('clientSelect').value = formData.client_id;
        document.getElementById('clientSearch').value = formData.client_name || '';
    }
    
    // Dates
    if (formData.invoice_date) {
        document.getElementById('invoiceDate').value = formData.invoice_date;
    }
    
    // ... autres champs
    
    // Articles
    if (formData.items) {
        invoiceItems = formData.items;
        updateInvoiceItemsDisplay();
    }
    
    calculateTotals();
}

function initInvoiceDrafts() {
    if (typeof addDraftButtons === 'function') {
        addDraftButtons(
            'invoice',
            '#invoiceDraftButtons',
            getInvoiceFormData,
            setInvoiceFormData
        );
    }
}

document.addEventListener('DOMContentLoaded', function() {
    const invoiceModal = document.getElementById('invoiceModal');
    if (invoiceModal) {
        invoiceModal.addEventListener('shown.bs.modal', function() {
            if (!document.getElementById('saveDraftBtn')) {
                initInvoiceDrafts();
            }
        });
    }
});
```

## Formulaires à intégrer

Liste des formulaires principaux qui bénéficieraient du système de brouillons :

### Priorité haute
- ✅ **Factures** (`invoices.html`) - Implémenté
- ⏳ **Produits** (`products.html`) - À implémenter
- ⏳ **Clients** (`clients.html`) - À implémenter
- ⏳ **Devis** (`quotations.html`) - À implémenter

### Priorité moyenne
- ⏳ **Fournisseurs** (`suppliers.html`)
- ⏳ **Factures fournisseurs** (`supplier_invoices.html`)
- ⏳ **Dettes clients** (`client_debts.html`)
- ⏳ **Achats quotidiens** (`daily_purchases.html`)

### Priorité basse
- ⏳ **Ventes quotidiennes** (`daily_sales.html`)
- ⏳ **Demandes clients** (`daily_requests.html`)
- ⏳ **Transactions bancaires** (`bank_transactions.html`)

## Migration de la base de données

La table `form_drafts` sera créée automatiquement au démarrage de l'application grâce à SQLAlchemy. Aucune migration manuelle n'est nécessaire.

Si vous utilisez Alembic, vous pouvez générer une migration :
```bash
alembic revision --autogenerate -m "Add form_drafts table"
alembic upgrade head
```

## Sécurité

- Les brouillons sont liés à l'utilisateur connecté (user_id)
- Un utilisateur ne peut voir que ses propres brouillons
- Les brouillons sont supprimés si l'utilisateur est supprimé (CASCADE)
- Les données sont stockées en JSON dans la base de données

## Personnalisation

### Modifier l'apparence des boutons
Éditez `static/js/form_drafts.js`, fonction `addDraftButtons()` :
```javascript
const buttonsHtml = `
    <div class="btn-group me-2" role="group">
        <button type="button" class="btn btn-outline-primary" id="saveDraftBtn">
            <i class="bi bi-save"></i> Votre texte
        </button>
        <!-- ... -->
    </div>
`;
```

### Ajouter des métadonnées aux brouillons
Modifiez le modèle `FormDraft` pour ajouter des colonnes supplémentaires :
```python
metadata_json = Column(Text, nullable=True)  # JSON pour métadonnées
```

## Dépannage

### Les boutons n'apparaissent pas
- Vérifiez que `form_drafts.js` est chargé avant votre script
- Vérifiez que le conteneur existe dans le DOM
- Vérifiez la console pour les erreurs JavaScript

### Les données ne se chargent pas correctement
- Vérifiez que `getFormData()` retourne un objet valide
- Vérifiez que `setFormData()` gère tous les champs
- Testez avec `console.log()` pour déboguer

### Erreur 401 (Non authentifié)
- Vérifiez que le token JWT est présent dans localStorage
- Vérifiez que l'utilisateur est bien connecté

## Support

Pour toute question ou problème, consultez la documentation de l'API ou contactez l'équipe de développement.
