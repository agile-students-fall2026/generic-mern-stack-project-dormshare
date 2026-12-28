# Free hosting migration (#312)

The user authorized choosing and implementing a free hosting replacement after
destroying the Droplet. The selected setup is Render Free for the existing full
stack Docker app and Cloudinary Free for persistent uploads. Atlas and Brevo stay
in place.

Requirements:

- Preserve the app's existing routes, response shapes and photo editing controls.
- Keep all database records and existing signing secrets. Do not seed on deploy.
- New listing photos must survive Render restarts and redeployments.
- Preserve owner authorization, 5 MB limits, image decoding and metadata removal.
- Keep provider credentials on the backend and return safe errors on failure.
- Make the destroyed Droplet's deployment path opt-in rather than automatic.
- Configure only free resources and retain historical grading evidence.
- Test the migration, obtain review, and report account-dependent live checks
  separately from synthetic tests.

Implementation and operational steps: [free hosting](../deployment/free-hosting.md).
