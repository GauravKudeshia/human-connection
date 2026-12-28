// Auth0 Post Login Action, installed separately. Scope it to this beta client.
// The Worker independently verifies issuer, audience, nonce, email, MFA and invitation.
exports.onExecutePostLogin = async (event, api) => {
  const client = event.secrets?.STAY_A_SEC_BETA_CLIENT_ID;
  if (!client || client !== event.client?.client_id) return;
  const values = event.transaction?.acr_values;
  const stepUp = "http://schemas.openid.net/pape/policies/2007/06/multi-factor";
  if (Array.isArray(values) && values.includes(stepUp))
    api.multifactor.enable("any", { allowRememberBrowser: false });
};
