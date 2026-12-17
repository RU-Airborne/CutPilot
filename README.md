<p align="center"> <img src="assets/icon.png" alt="CutPilot logo" width="160"> </p>

# CutPilot

**Laser-cut prep and part tracking for SolidWorks assemblies.**

CutPilot takes a 3D assembly and automatically turns it into cutting PDFs. It also tracks what has actually been cut on the 3D model.

When you finish cutting pieces for a part, log it in the **Cut tracker**. Whoever takes over the next shift can see the progress. You can run it completely offline on your own machine, or sync to GitHub with **Team sync** to share progress per branch. Teammates using [SolidLocker](https://github.com/RU-Airborne/SolidLocker) can see those counts without installing CutPilot.


<p align="center"> <img src="docs/images/part-review.png" alt="Part review showing an outlined assembly alongside the parts list, materials, and quantities"> <br> <em>Cut status view.</em> </p>

<p align="center"> <img src="docs/images/cut-tracker.png" alt="Cut tracker showing a highlighted part with one of two pieces cut and a field for comments"> <br> <em>A partially cut piece.</em> </p>

---

## Getting started

### Requirements

* **Windows x64** for the desktop installer.
* **SolidWorks** (Windows) if you're preparing native `.SLDPRT` / `.SLDASM` files. Otherwise, a teammate can export a prepared STEP file for that revision.
* **GitHub account** if you want repo integration and Team sync.

### Install

1. Download `CutPilot-<version>-Setup.exe` from [Releases](https://github.com/RU-Airborne/CutPilot/releases).
2. Run the installer, or [build it from source](#building-from-source).
3. Launch CutPilot.

## How it works

1. **Open the model.** For GitHub projects, pick the branch and file in the top bar.
2. **Review the parts.** Click a part in the list or on the model to zoom in and inspect its flat profile, holes, slots, and grain arrow. Set the material/thickness, adjust assembly copies or spares, and click **Mark ready to cut**.
3. **Export PDFs.** Export a single part with **Export PDF**, or click **PDF export → Export all reviewed parts** to batch export everything across all tabs (even if filtered or partially cut).
4. **Nest and cut.** Bring the PDFs into your nesting software at 100% scale. Double-check a known dimension, verify grain orientation, and apply kerf compensation as usual.
5. **Log progress.** Open **Cut tracker**, select the part, and update **Pieces cut**. Leave a note if the next person needs to know something.
6. **Save or share.** Click **Save** for a local project file, or **Team sync** to push counts to GitHub. Team sync shares a prepared STEP export by default and replaces it when the model or a dependency changes. Turn off **Share STEP files automatically** to sync cuts only. Git history retains earlier exports.

**RU Airborne Google sign-in.** In **Settings**, sign in to GitHub with an account that can read the private `RU-Airborne/CutPilot-Config` repository. Then choose **Sign in with Google** in Settings or Cut tracker. CutPilot downloads and verifies the desktop client when you request sign-in. If you use a fine-grained token, include the config repository with **Contents → Read** permission. Sign in with the Google account that has access to the sheet. Google’s audience settings and spreadsheet sharing still apply.

CutPilot keeps the team client and Google session in encrypted local storage after successful sign-in. Signing out of Google removes both. Signing out of GitHub alone leaves Google connected. Existing manually imported clients still work. Other teams can import a client from **Settings → Google Sheets → Setup guide → Choose client JSON…**.

**Optional Google Sheets reports.** Publish the model’s report from **Cut tracker → Google Sheets**. While someone has this branch and model open with Team sync and both accounts signed in, CutPilot checks the report every 15 seconds. It sends edits to materials, thickness, quantities, cut counts and comments to GitHub. For an older report, preview existing edits before publishing. If the same field changed in both places, use **Preview edits** to accept the sheet or **Publish report** to replace columns A–I with the tracker.

<p align="center"> <img src="docs/images/part-details.png" alt="Part inspector with a tapered profile, grain arrow, stock thickness, and required quantity" width="800"> <br> <em>Checking a profile against the assembly. The blue arrow marks grain direction.</em> </p>

<p align="center"> <img src="docs/images/pdf-export.png" alt="PDF export queue showing reviewed parts with material, thickness, quantity, and export buttons" width="800"> <br> <em>Verify quantities here before exporting a single part or the whole batch.</em> </p>

## Troubleshooting

* **Can't export a part:** Make sure it isn't excluded, has a valid profile and stock selected, and is marked ready. If GitHub has a newer CAD revision, finish preparing that first.
* **Part was automatically excluded:** CutPilot looks for flat parts with through-cuts. Complex 3D geometry or large steps probably need a different process.
* **Counts don't match between two computers:** Check that you're both on the same repo, branch, file, and configuration, that both loaded the team version, and that any source subassemblies have been synced.
* **SolidWorks keeps reopening:** A modified dependency can invalidate the cached export. Close any local copies of those CAD files, re-prepare the model, and share the new STEP files if your team uses them.

## Building from source

You'll need Node.js 22+ and Python 3.12.

### Setup

```powershell
git clone https://github.com/RU-Airborne/CutPilot.git
Set-Location CutPilot

npm install --global pnpm@11.25.0
pnpm install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js

py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt pypdf==7.1.1
```

### Run locally

```powershell
.\scripts\build-solidworks.ps1
pnpm build
pnpm desktop
```

Try the [sample STEP file](examples/training-wing.step) and [parts list](examples/training-wing.csv) without opening SolidWorks.

### Run the tests

```powershell
pnpm test
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe scripts/smoke_worker.py
```

### Package Windows installer

```powershell
.\scripts\build-solidworks.ps1
.\.venv\Scripts\python.exe -m pip install pyinstaller==6.22.3
.\.venv\Scripts\python.exe -m PyInstaller --noconfirm --clean --onedir `
  --name cutpilot-cad --paths . `
  --add-data "backend/tracker-format.json:backend" `
  --collect-all OCP --collect-all cadquery `
  --distpath backend-dist --workpath backend-build backend/worker.py
.\.venv\Scripts\python.exe scripts/smoke_worker.py backend-dist/cutpilot-cad/cutpilot-cad.exe
pnpm package:win
```

The installer outputs to `release/CutPilot-<version>-Setup.exe`.

## Licence

[GPL-3.0](LICENSE)
