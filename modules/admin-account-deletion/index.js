const ACCOUNT_DELETE_ENDPOINT = "/functions/v1/admin-delete-account";
export async function deleteAdminAccount({ url, anonKey, accessToken, userId, fetchImpl = fetch }) {
    if (!url || !anonKey || !accessToken) throw new Error("Session administrateur ou configuration Supabase indisponible.");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(userId || ""))) throw new Error("Identifiant de compte invalide.");
    const response = await fetchImpl(`${url.replace(/\/$/, "")}${ACCOUNT_DELETE_ENDPOINT}`, {
        method: "POST",
        headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId })
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 207 && data.deleted === true && data.storage_cleanup_complete === false) return data;
    if (!response.ok) throw new Error(data.error || data.message || `Suppression Supabase HTTP ${response.status}`);
    if (data.deleted !== true || data.storage_cleanup_complete !== true) throw new Error("Réponse serveur incomplète : suppression ou nettoyage non confirmé.");
    return data;
}
