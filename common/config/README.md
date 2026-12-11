# Application configuration

`config.json` provides the backend/frontend language configuration; `config.example.json` shows its expected shape. `reference_limits.json` contains the app-wide per-role and overall reference limits, which the API shares with the frontend. These limits are independent of model capabilities. Restart both the API and worker after changing either file. `CHARFORGE_CONFIG_PATH` selects an alternate language configuration file. See the [project README](../../README.md) for configuration details.
