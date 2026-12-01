# Deploy QuoteTrace Forge via GitHub Pages

1. Set repository **Public** in GitHub.
2. Go to **Settings > Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**.
4. Select branch **main**, folder **/docs**, and Save.
5. Wait for GitHub's deployment to complete and open the URL shown by GitHub Pages. Verify all JS and CSS URLs work.
6. In Devpost, enter that live URL and the public repository URL. Do not use localhost URLs.

The `/docs` directory is an unchanged static copy of the original project's `index.html` and `src` assets (not a new implementation). No API credentials or install steps are needed.

Local tests: `cd quotetrace-forge && node tests/run-tests.js`.
