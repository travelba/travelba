/** Le POST historique répond 303 vers l’accueil. Un 2xx compte aussi. */
export function visaTaskDoneOk(status: number) {
  return status === 303 || (status >= 200 && status < 300);
}
