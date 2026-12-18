# CutPilot Data

This branch is automatically managed by [CutPilot](https://github.com/RU-Airborne/CutPilot) and stores shared laser-cutting progress for this repository.

> [!WARNING]
> **Do not merge, delete, or manually modify this branch.** Doing so may cause tracking data to be lost.

## What's stored here

- `production.json` — Part information, cutting progress, comments, revision history, and the optional repository spreadsheet ID. Google credentials stay on each device.
- `step/` — The latest shared STEP export for each design branch and model. Earlier exports remain in Git history.

Cutting progress is tracked separately for each design branch and assembly. [SolidLocker](https://github.com/RU-Airborne/SolidLocker) reads this data to display manufacturing progress and warn designers about changes to previously cut parts.

Manage all cutting data through CutPilot's **Team sync**.
