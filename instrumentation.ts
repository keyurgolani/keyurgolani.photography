// Runs once when a server starts. The build also loads it, so skip that phase.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // #15's one-uid rule: the curator writes the data root, so it starts only as the data root's owner, before
    // any other step and before its first lock or write (lib/curation/auth/owner-startup.ts).
    const { curatorOwnerProblem } = await import('./lib/curation/auth/owner-startup');
    const wrongOwner = curatorOwnerProblem(process.env);
    if (wrongOwner !== null) {
      console.error(`WRONG_OWNER: ${wrongOwner} Stopping.`);
      process.exit(1);
    }
    // Before the first photograph is asked for: every file is sent with its size (lib/http/contentLength.ts).
    const { installContentLength } = await import('./lib/http/contentLength');
    installContentLength();
    const { checkSiteUrl } = await import('./lib/site/config');
    checkSiteUrl();
    // With CURATION_ENABLED=true, a server told to listen, or listening, beyond loopback, or
    // with a bad CURATOR_TUNNEL_PORT, CURATOR_HOST_PORT, CURATOR_EXTRA_HOSTS, or a CURATOR_PUBLISH
    // that is neither loopback nor a private address, stops here. Next has already opened its
    // port by now, so every curator request is also refused on its own until
    // the process exits (lib/curation/auth/policy.ts).
    const { curatorSecretsProblem, curatorStartupProblem } = await import('./lib/curation/auth/policy');
    const problem = curatorStartupProblem(process.env, process.argv);
    if (problem !== null) {
      console.error(`CURATION_ENABLED is true, but ${problem}. See docs/curator.md for where the curator may listen and publish. Stopping.`);
      process.exit(1);
    }
    // Missing or unusable secret files don't stop it: every curator path
    // answers 503 until they're fixed, and it never runs without them. The
    // message names the setting and the problem, never a value.
    const secrets = curatorSecretsProblem(process.env);
    if (secrets !== null) {
      console.error(`CURATION_ENABLED is true, but ${secrets}. Every path answers 503 until the curator's secret files are in place: see docs/curator.md.`);
    }
    // Logs which portrait About shows, or why it shows none, then encodes its
    // derivatives in the background. Never throws, so a bad file can't stop the server.
    const { checkAboutPortrait } = await import('./lib/siteConfig/aboutPortrait');
    const { warmPortraitVariants } = await import('./lib/siteConfig/portraitVariants');
    await checkAboutPortrait();
    void warmPortraitVariants();
  }
}
