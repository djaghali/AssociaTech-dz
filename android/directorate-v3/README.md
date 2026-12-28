# Directorate v3

These patches target the Directorate Check v2 test build. The Android Studio project and signing material are separate.

- Apply MainActivity.patch to the decoded MainActivity.smali. Registration clears the previous account. Login keeps its validated code and ID through the NFC and face checks.
- Apply Trace.patch to the v2 transport helper. Replace __SAME_PLATFORM_BRIDGE_URL__ with the existing PlatformApiClient URL before building. Keep the installed app's package and signing certificate.
- Test.java exercises the helper with a mock transport, Android API classes and org.json. Test the NFC and face flow on a physical phone.

The bridge checks the account code and matches the scanned NIN. Face verification runs locally. Listing assignments does not bind an installation. Starting a session claims it under a script lock. A failed report sync keeps that claim. A successful sync releases it and marks the session closed.

Run `node tests/rep-device.cjs`, `node tests/rep-sync.cjs` and `node tests/ballots.cjs` from the repository root. The device test uses fictional records and mocked persistence.
