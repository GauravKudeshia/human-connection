import { requireCondition as need } from "./errors.mjs";
import { isolatedBeta } from "./beta-access.mjs";

const mailbox = value => typeof value === "string" && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);

export function safetyEmailConfigured(config) {
  return isolatedBeta(config) && config.NOTIFICATION_MODE === "safety-email" &&
    typeof config.MARKETPLACE_ALERT_EMAIL?.send === "function" &&
    mailbox(config.MARKETPLACE_ALERT_FROM) && mailbox(config.MARKETPLACE_SAFETY_EMAIL) &&
    config.MARKETPLACE_SAFETY_EMAIL === config.MARKETPLACE_BETA_OWNER_EMAIL;
}

// Acknowledgement means accepted by the email service. Verify inbox delivery separately.
export function createSafetyEmail(config) {
  need(safetyEmailConfigured(config),"ALERT_CONFIGURATION","Configure the dedicated safety email binding.",503);
  return {
    safetyOnly:true,
    async send({kind}) {
      need(kind === "operations_alert","INVALID_ALERT","Only operations alerts are supported.",400);
      const receipt = await config.MARKETPLACE_ALERT_EMAIL.send({
        from:config.MARKETPLACE_ALERT_FROM,
        to:config.MARKETPLACE_SAFETY_EMAIL,
        subject:"Stay a Sec · Safety review needed",
        text:"An unresolved safety alert needs your attention. Sign in through your saved staff workspace and open the safety queue.",
      });
      need(typeof receipt?.messageId === "string" && receipt.messageId.length>0,
        "DELIVERY_UNCONFIRMED","Email acceptance was not confirmed.",502);
    },
  };
}
