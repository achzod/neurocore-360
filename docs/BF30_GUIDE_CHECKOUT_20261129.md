# Guide Peptides : codes promotionnels au checkout

Le guide utilise un checkout dédié et non la route générale des analyses. La validation publique d’un code pour GUIDE_PEPTIDES ne prouvait donc pas son application au paiement. Le formulaire accepte désormais un code, affiche le montant en centimes calculé et le serveur revalide expiration, activation, quota et produit via storage.validatePromoCode avant de créer une session Stripe AE.

Le prix de base reste 9900 centimes. BF30 à 30 % donne exactement 6930. Le prix promotionnel utilise price_data afin de ne jamais réutiliser un Price ID plein tarif. Aucun coupon Stripe global ni tarif permanent n’est créé ou changé. Un code refusé bloque explicitement : jamais de repli silencieux au plein tarif. Les promotions gratuites ne sont pas prises en charge par ce checkout payé.

Les metadata serveur conservent code, taux, base et montant attendu. La livraison reconnaît les sessions remisées sans fausse alerte de montant ; les sessions historiques sans promo restent contrôlées à 9900. Le compteur d’utilisation est incrémenté après enregistrement idempotent d’un achat payé, sans bloquer la livraison si le compteur est indisponible.

Le paramètre public ?promo=BF30 préremplit et vérifie le code, sans contourner la revalidation serveur. Contrôler aussi les erreurs et la suppression du code, les écrans 320/390/768/1200, un checkout live non payé, puis expirer toutes les sessions QA.

Tests : guidePeptides.test.ts, guidePeptidesPromotions.test.ts, stripeCheckoutPaymentMethods.test.ts, build production, contrôle navigateur et montant Stripe live.
