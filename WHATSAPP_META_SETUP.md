# Meta WhatsApp Cloud API setup

This application uses Meta's official WhatsApp Cloud API directly. It does not use Twilio or an unofficial WhatsApp Web client.

## 1. Create and configure a Meta app

1. Sign in to [Meta for Developers](https://developers.facebook.com/) and create an app associated with the business that owns the WhatsApp number.
2. Add the **WhatsApp** product and complete the Cloud API setup for the intended WhatsApp Business Account (WABA).
3. Use a Meta-provided test number while developing, or add and verify a production business phone number. Confirm that the recipient numbers are eligible for the selected test/production environment.
4. In the WhatsApp API setup page, record the **Phone Number ID** and **WhatsApp Business Account ID**. These IDs are not access tokens, but keep the access token and App Secret private.
5. For deployment, create a Meta Business system user, assign only the required app/WABA assets, and generate a durable token with the `whatsapp_business_messaging` and `whatsapp_business_management` permissions. Use a temporary token only for short-lived development checks.
6. In the app's basic settings, copy the **App Secret**. Do not put it in browser code, Vite variables, commits, support tickets, or logs.
7. Choose a currently supported Graph API version and set it explicitly. The service will not choose a version automatically.

## 2. Configure the backend

Copy `backend/.env.example` to `backend/.env`. Set the values below in the backend environment only:

```env
WHATSAPP_ADMIN_TOKEN=use-a-long-random-administrator-token
META_WHATSAPP_ACCESS_TOKEN=
META_WHATSAPP_PHONE_NUMBER_ID=
META_WHATSAPP_BUSINESS_ACCOUNT_ID=
META_WHATSAPP_APP_SECRET=
META_WHATSAPP_VERIFY_TOKEN=use-a-separate-long-random-webhook-token
META_WHATSAPP_API_VERSION=vXX.X
META_WHATSAPP_TEMPLATE_LANGUAGE=en_US
META_WHATSAPP_NEW_LEAD_TEMPLATE=
META_WHATSAPP_AUDIT_COMPLETED_TEMPLATE=
WHATSAPP_NOTIFY_NEW_LEADS=false
WHATSAPP_NOTIFY_AUDIT_COMPLETED=false
```

Replace `vXX.X` with the Graph API version currently supported by Meta; it is a placeholder, not a valid version. Keep the two random tokens distinct. Restrict access to `.env`, use a secret manager in deployment, and never prefix Meta credentials with `VITE_`.

The WhatsApp management UI asks for `WHATSAPP_ADMIN_TOKEN`. It is stored in this browser tab's session storage and sent only to protected WhatsApp management endpoints. This token is not a substitute for application user authentication; do not expose the administrative API publicly without an access-control layer.

Restart the backend after setting environment variables. `GET /api/whatsapp/health` reports safe configuration state and checks the configured phone number with Graph API. It does not return the access token or App Secret.

## 3. Register the webhook

1. Deploy the backend behind a publicly reachable HTTPS URL.
2. In the Meta app's **Webhooks** product, configure the callback URL:

   `https://YOUR_PUBLIC_BACKEND_HOST/api/whatsapp/webhook`

3. Enter the exact `META_WHATSAPP_VERIFY_TOKEN` configured in the backend. Meta's GET verification request must use `hub.mode=subscribe`; the backend returns `hub.challenge` only when the token matches.
4. Subscribe the app to the **WhatsApp Business Account** object and its `messages` field. Confirm the app is subscribed to the intended WABA.
5. The backend verifies each POST using `X-Hub-Signature-256` and the raw request body with HMAC-SHA256 and `META_WHATSAPP_APP_SECRET`. Do not place a reverse proxy or middleware in front of this route that rewrites the body.
6. The endpoint processes inbound messages and Meta status notifications. Status updates can be `sent`, `delivered`, `read`, or `failed`; Meta's API acceptance by itself is stored as `QUEUED`, not delivery.

Webhook requests with a missing or invalid signature, invalid JSON, or mismatched configured WABA/phone-number IDs are rejected. Repeated provider events are deduplicated.

## 4. Configure approved templates

1. In WhatsApp Manager, create message templates with the required category, language, and components.
2. Wait until Meta reports each template as `APPROVED`. A pending, rejected, or wrong-language template cannot be sent by this application.
3. For automatic messages, configure the exact approved template names in `META_WHATSAPP_NEW_LEAD_TEMPLATE` and/or `META_WHATSAPP_AUDIT_COMPLETED_TEMPLATE`. Keep automatic notifications disabled until consent, templates, and recipients have been verified.
4. The UI lists currently approved templates and their languages. Enter body parameters one per line in the exact order required by that template.
5. Business-initiated messages outside Meta's 24-hour customer-service window must use an approved template. Free-form text is rejected outside that window; this integration does not try to bypass Meta's policies.

## 5. Consent and opt-out behavior

Only saved leads with `whatsappOptIn=true`, a consent timestamp, and no opt-out timestamp may be messaged. The backend enforces this for manual and automated sends. Record consent only when the customer explicitly agrees to WhatsApp communication.

Incoming `STOP` and `UNSUBSCRIBE` messages set the lead's opt-in to false and record the opt-out timestamp and source. Opted-out leads are blocked from subsequent sends. The application does not send an automated acknowledgement for these keywords.

## 6. Send and verify messages

1. Start the backend and frontend, enter `WHATSAPP_ADMIN_TOKEN` on the Leads & WhatsApp page, and confirm the connection status.
2. Create or select a lead with valid explicit WhatsApp consent. Use a recipient allowed by the Meta test number or the business's messaging configuration.
3. Within the 24-hour customer-service window, send text. For business-initiated messages outside that window, select an approved template.
4. The authorized backend endpoint `POST /api/whatsapp/send` accepts either:

   ```json
   { "leadId": 1, "message": "Your audit is complete." }
   ```

   or:

   ```json
   {
     "leadId": 1,
     "templateName": "approved_template",
     "languageCode": "en_US",
     "parameters": ["Customer", "Audit details"]
   }
   ```

   Include `Authorization: Bearer WHATSAPP_ADMIN_TOKEN`. Requests are rate limited.
5. A successful response means Meta accepted the API request and returned a message ID. It does **not** mean the message was delivered or read. Confirm `SENT`, `DELIVERED`, or `READ` only after a valid signed status webhook arrives.
6. Send a message from the recipient back to the business number to check inbound webhook handling. Send `STOP` only with a test lead when validating opt-out behavior.
7. Inspect stored message direction, body/template, timestamps, status, and errors in the management page. Do not use frontend redirects or API acceptance as proof of delivery.

Automated tests mock Graph API responses and never send real messages. A real send/receive/delivery test requires valid Meta credentials, recipient availability, and a reachable HTTPS callback. Do not describe live API or webhook behavior as verified unless those real steps were completed and their evidence recorded.

## Troubleshooting

- **Health reports missing or invalid settings:** check only the named variable names in the backend environment; do not paste secret values into logs or tickets.
- **Graph API authentication/permission error:** verify the token is current and the system user has the required WABA/app assignments and permissions.
- **Template rejected:** confirm exact template name and language and that its Meta status is `APPROVED`.
- **Free-form send rejected:** verify the customer-service window is open or use an approved template.
- **Webhook verification fails:** compare the configured verify token and callback URL; ensure the callback is HTTPS and accessible to Meta.
- **Webhook signature fails:** verify the App Secret and ensure the request body reaches Express unchanged.
- **No delivery status appears:** verify the app is subscribed to the correct WABA's `messages` field and that Meta can reach the callback URL. API acceptance alone does not confirm delivery.
- **Recipient cannot receive a test message:** confirm that Meta's test-number restrictions are met or complete the required business/recipient configuration.
