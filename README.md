# Zoe-Life Natural Linen Email Studio

A separately branded email composition and distribution workspace adapted from the supplied LINK Email Distributor.

## Features
- Three-step compose, recipients and review workflow
- Rich email blocks: text, buttons, images, image groups, image/text, GIF and video thumbnail
- Image uploads to Vercel Blob, optional logo and signature
- File attachments
- Individual email delivery through Brevo (recipient addresses are not exposed to one another)
- Password-protected workspace
- Maximum 200 recipients per send batch

## Deploy to Vercel
1. Create a new GitHub repository for this project and upload all files.
2. Import that repository into Vercel.
3. Add these Environment Variables in Vercel Project Settings → Environment Variables:
   - `APP_PASSWORD` = a new, private password for this workspace
   - `BREVO_API_KEY` = the Brevo API key for the Zoe-Life sending account
   - `SENDER_EMAIL` = the verified sender email address in Brevo (for example `comfort@zoelife.co.za`, once verified)
   - `SENDER_NAME` = `Zoe-Life Natural Linen`
   - No manually-created `BLOB_READ_WRITE_TOKEN` is needed when the Vercel project is connected to Blob using OIDC. Keep the automatically-added `BLOB_STORE_ID` and OIDC connection variables.
   - `COPY_EMAIL` = optional address to receive a copy of each campaign; leave unset to disable copies
4. Redeploy after setting the variables.

## Blob storage authentication
- This version uses the current `@vercel/blob` SDK with Vercel OIDC authentication. Vercel supplies short-lived credentials to deployed Functions, so a long-lived `BLOB_READ_WRITE_TOKEN` is not required when the Blob store connection is configured for OIDC.
- The upload endpoint intentionally does not check for `BLOB_READ_WRITE_TOKEN`; the SDK resolves the available OIDC credentials and connected `BLOB_STORE_ID`.
- If the Blob store connection is still using legacy static-token authentication, configure that connection as documented by Vercel or add its read-write token as `BLOB_READ_WRITE_TOKEN`.

## Important
- Verify the sending domain and sender address in Brevo before sending campaigns.
- Do not reuse the LINK Brevo API key or password unless the account owner explicitly wants the accounts shared.
- The workspace is separate, but Brevo and Vercel credentials must be configured for the Zoe-Life deployment.
- The default visual identity uses a natural linen / muted sage / warm stone palette. Upload the approved Zoe-Life logo in the composer to use the exact artwork in email headers and footers.
- `comfort@zoelife.co.za` and `https://zoelife.co.za` are prefilled from the Zoe-Life Natural Linen project details. Confirm the sender address is verified in Brevo.
