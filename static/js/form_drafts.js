/**
 * Module de gestion des brouillons de formulaires
 * Permet de sauvegarder, charger et gérer les brouillons pour tous les formulaires de l'application
 */

class FormDraftManager {
    constructor(formType) {
        this.formType = formType;
        this.apiBase = '/api/form-drafts';
    }

    /**
     * Sauvegarder un brouillon
     * @param {string} draftName - Nom du brouillon
     * @param {object} formData - Données du formulaire
     * @param {number|null} draftId - ID du brouillon (null pour créer, sinon mettre à jour)
     */
    async saveDraft(draftName, formData, draftId = null) {
        try {
            const token = localStorage.getItem('token');
            if (!token) {
                throw new Error('Non authentifié');
            }

            const payload = {
                form_type: this.formType,
                draft_name: draftName,
                form_data: formData
            };

            let response;
            if (draftId) {
                // Mise à jour d'un brouillon existant
                response = await fetch(`${this.apiBase}/${draftId}`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify(payload)
                });
            } else {
                // Création d'un nouveau brouillon
                response = await fetch(this.apiBase, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify(payload)
                });
            }

            if (!response.ok) {
                const error = await response.json();
                throw new Error(error.detail || 'Erreur lors de la sauvegarde du brouillon');
            }

            return await response.json();
        } catch (error) {
            console.error('Erreur saveDraft:', error);
            throw error;
        }
    }

    /**
     * Lister tous les brouillons pour ce type de formulaire
     */
    async listDrafts() {
        try {
            const token = localStorage.getItem('token');
            if (!token) {
                throw new Error('Non authentifié');
            }

            const response = await fetch(`${this.apiBase}?form_type=${this.formType}`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!response.ok) {
                throw new Error('Erreur lors de la récupération des brouillons');
            }

            return await response.json();
        } catch (error) {
            console.error('Erreur listDrafts:', error);
            throw error;
        }
    }

    /**
     * Récupérer un brouillon spécifique
     */
    async getDraft(draftId) {
        try {
            const token = localStorage.getItem('token');
            if (!token) {
                throw new Error('Non authentifié');
            }

            const response = await fetch(`${this.apiBase}/${draftId}`, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!response.ok) {
                throw new Error('Erreur lors de la récupération du brouillon');
            }

            return await response.json();
        } catch (error) {
            console.error('Erreur getDraft:', error);
            throw error;
        }
    }

    /**
     * Supprimer un brouillon
     */
    async deleteDraft(draftId) {
        try {
            const token = localStorage.getItem('token');
            if (!token) {
                throw new Error('Non authentifié');
            }

            const response = await fetch(`${this.apiBase}/${draftId}`, {
                method: 'DELETE',
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });

            if (!response.ok) {
                throw new Error('Erreur lors de la suppression du brouillon');
            }

            return true;
        } catch (error) {
            console.error('Erreur deleteDraft:', error);
            throw error;
        }
    }

    /**
     * Afficher le modal de sauvegarde de brouillon
     * @param {function} onSave - Callback appelé avec (draftName) quand l'utilisateur sauvegarde
     */
    showSaveDraftModal(onSave) {
        const modalHtml = `
            <div class="modal fade" id="saveDraftModal" tabindex="-1">
                <div class="modal-dialog">
                    <div class="modal-content">
                        <div class="modal-header">
                            <h5 class="modal-title">
                                <i class="bi bi-save me-2"></i>Sauvegarder en brouillon
                            </h5>
                            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                        </div>
                        <div class="modal-body">
                            <div class="mb-3">
                                <label for="draftNameInput" class="form-label">Nom du brouillon</label>
                                <input type="text" class="form-control" id="draftNameInput" 
                                       placeholder="Ex: Facture client ABC" required>
                                <div class="form-text">Donnez un nom descriptif pour retrouver facilement ce brouillon</div>
                            </div>
                        </div>
                        <div class="modal-footer">
                            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Annuler</button>
                            <button type="button" class="btn btn-primary" id="confirmSaveDraft">
                                <i class="bi bi-save me-2"></i>Sauvegarder
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Supprimer le modal existant s'il y en a un
        const existingModal = document.getElementById('saveDraftModal');
        if (existingModal) {
            existingModal.remove();
        }

        // Ajouter le nouveau modal
        document.body.insertAdjacentHTML('beforeend', modalHtml);

        const modal = new bootstrap.Modal(document.getElementById('saveDraftModal'));
        const input = document.getElementById('draftNameInput');
        const confirmBtn = document.getElementById('confirmSaveDraft');

        confirmBtn.onclick = () => {
            const draftName = input.value.trim();
            if (!draftName) {
                alert('Veuillez entrer un nom pour le brouillon');
                return;
            }
            modal.hide();
            onSave(draftName);
        };

        modal.show();

        // Focus sur l'input
        document.getElementById('saveDraftModal').addEventListener('shown.bs.modal', () => {
            input.focus();
        });

        // Permettre la validation avec Enter
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                confirmBtn.click();
            }
        });
    }

    /**
     * Afficher le modal de chargement de brouillon
     * @param {function} onLoad - Callback appelé avec (draft) quand l'utilisateur charge un brouillon
     */
    async showLoadDraftModal(onLoad) {
        try {
            const drafts = await this.listDrafts();

            if (drafts.length === 0) {
                alert('Aucun brouillon disponible pour ce formulaire');
                return;
            }

            const draftsListHtml = drafts.map(draft => {
                const createdDate = new Date(draft.created_at).toLocaleDateString('fr-FR');
                const updatedDate = new Date(draft.updated_at).toLocaleDateString('fr-FR');
                return `
                    <div class="list-group-item list-group-item-action draft-item" data-draft-id="${draft.draft_id}">
                        <div class="d-flex w-100 justify-content-between align-items-start">
                            <div class="flex-grow-1">
                                <h6 class="mb-1">${draft.draft_name}</h6>
                                <small class="text-muted">
                                    Créé le ${createdDate} • Modifié le ${updatedDate}
                                </small>
                            </div>
                            <button type="button" class="btn btn-sm btn-outline-danger delete-draft-btn" 
                                    data-draft-id="${draft.draft_id}" title="Supprimer">
                                <i class="bi bi-trash"></i>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            const modalHtml = `
                <div class="modal fade" id="loadDraftModal" tabindex="-1">
                    <div class="modal-dialog modal-lg">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title">
                                    <i class="bi bi-folder-open me-2"></i>Charger un brouillon
                                </h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                            </div>
                            <div class="modal-body">
                                <div class="list-group" id="draftsList">
                                    ${draftsListHtml}
                                </div>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fermer</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;

            // Supprimer le modal existant
            const existingModal = document.getElementById('loadDraftModal');
            if (existingModal) {
                existingModal.remove();
            }

            document.body.insertAdjacentHTML('beforeend', modalHtml);

            const modal = new bootstrap.Modal(document.getElementById('loadDraftModal'));

            // Gérer le clic sur un brouillon
            document.querySelectorAll('.draft-item').forEach(item => {
                item.addEventListener('click', async (e) => {
                    // Ne pas déclencher si on clique sur le bouton supprimer
                    if (e.target.closest('.delete-draft-btn')) {
                        return;
                    }

                    const draftId = parseInt(item.dataset.draftId);
                    try {
                        const draft = await this.getDraft(draftId);
                        modal.hide();
                        onLoad(draft);
                    } catch (error) {
                        alert('Erreur lors du chargement du brouillon: ' + error.message);
                    }
                });
            });

            // Gérer la suppression
            document.querySelectorAll('.delete-draft-btn').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const draftId = parseInt(btn.dataset.draftId);
                    
                    if (!confirm('Êtes-vous sûr de vouloir supprimer ce brouillon ?')) {
                        return;
                    }

                    try {
                        await this.deleteDraft(draftId);
                        // Retirer l'élément de la liste
                        btn.closest('.draft-item').remove();
                        
                        // Si plus de brouillons, fermer le modal
                        if (document.querySelectorAll('.draft-item').length === 0) {
                            modal.hide();
                            alert('Tous les brouillons ont été supprimés');
                        }
                    } catch (error) {
                        alert('Erreur lors de la suppression: ' + error.message);
                    }
                });
            });

            modal.show();
        } catch (error) {
            alert('Erreur lors de la récupération des brouillons: ' + error.message);
        }
    }
}

/**
 * Ajouter les boutons de gestion des brouillons à un formulaire
 * @param {string} formType - Type de formulaire (invoice, product, client, etc.)
 * @param {string} containerSelector - Sélecteur du conteneur où ajouter les boutons
 * @param {function} getFormData - Fonction qui retourne les données du formulaire
 * @param {function} setFormData - Fonction qui remplit le formulaire avec les données
 */
function addDraftButtons(formType, containerSelector, getFormData, setFormData) {
    const container = document.querySelector(containerSelector);
    if (!container) {
        console.error('Conteneur non trouvé:', containerSelector);
        return;
    }

    const draftManager = new FormDraftManager(formType);

    // Créer les boutons
    const buttonsHtml = `
        <div class="btn-group me-2" role="group" aria-label="Gestion des brouillons">
            <button type="button" class="btn btn-outline-secondary" id="saveDraftBtn" title="Sauvegarder en brouillon">
                <i class="bi bi-save"></i> Brouillon
            </button>
            <button type="button" class="btn btn-outline-secondary" id="loadDraftBtn" title="Charger un brouillon">
                <i class="bi bi-folder-open"></i>
            </button>
        </div>
    `;

    container.insertAdjacentHTML('afterbegin', buttonsHtml);

    // Gérer le clic sur "Sauvegarder en brouillon"
    document.getElementById('saveDraftBtn').addEventListener('click', () => {
        draftManager.showSaveDraftModal(async (draftName) => {
            try {
                const formData = getFormData();
                await draftManager.saveDraft(draftName, formData);
                alert('Brouillon sauvegardé avec succès !');
            } catch (error) {
                alert('Erreur lors de la sauvegarde: ' + error.message);
            }
        });
    });

    // Gérer le clic sur "Charger un brouillon"
    document.getElementById('loadDraftBtn').addEventListener('click', () => {
        draftManager.showLoadDraftModal((draft) => {
            if (confirm(`Charger le brouillon "${draft.draft_name}" ? Les données actuelles du formulaire seront remplacées.`)) {
                setFormData(draft.form_data);
                alert('Brouillon chargé avec succès !');
            }
        });
    });

    return draftManager;
}
