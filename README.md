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
6. **Save or share.** Click **Save** for a local project file, or **Team sync** to push counts to GitHub. By default, CutPilot checks GitHub for team changes every 15 seconds and sends a batch 30 seconds after the first pending edit. Adjust both intervals in **Settings** under **Team sync**. Choose **Sync cuts and STEP files** to start. If a team tracker exists, CutPilot starts with its cut counts. On Windows, CutPilot uses SolidWorks to prepare missing STEP files and uploads them when the model or a dependency changes. Other computers pick up the shared export on the next CAD check. Clear **Include STEP files** to sync cuts only. PDF exports stay local. Git history retains earlier exports.

<p align="center"> <img src="docs/images/part-details.png" alt="Part inspector with a tapered profile, grain arrow, stock thickness, and required quantity" width="800"> <br> <em>Checking a profile against the assembly. The blue arrow marks grain direction.</em> </p>

<p align="center"> <img src="docs/images/pdf-export.png" alt="PDF export queue showing reviewed parts with material, thickness, quantity, and export buttons" width="800"> <br> <em>Verify quantities here before exporting a single part or the whole batch.</em> </p>

With a live Google Sheets link, changing **Number of sets** updates **Required** in column K. For a rib used once per set, two sets require two ribs. **Spare** and **Pieces cut** stay unchanged.
### Reviewing material groups

In **Part review** and **Cut tracker**, use **↑** and **↓** or **Previous** and **Next** just above the Materials and Cut status toolbar in the 3D viewer. Navigation follows the visible parts in the active list or queue, even with the sidebar hidden. Selecting an excluded part turns off **Hide excluded** and leaves the part excluded from cutting.

**Part review** opens in **Materials** and **Cut tracker** opens in **Cut status**. You can switch views in the toolbar. Grain arrows are on by default for the selected part. In Materials, other parts stay outlined until you select them.

**Split by material** is below the stock selectors for a part with multiple placements. Pick the new material, then click individual pieces, numbered labels, or rows. Matching numbers and colors identify the same placement even when CAD names repeat. The coordinate is the center of the placement’s bounding box along the axis with the greatest separation. Required totals include assembly copies. Completed cuts stay with the original group. Confirm with **Split material** or cancel to discard the preview. The viewer switches to **Materials** after a split. Select a label to open its group, or clear the selection to see the assembly legend.

**Merge groups** lets you combine material groups from the same part and revision. Choose the stock to keep, then select whole groups on the model or in the list. The model previews the merged result while the list shows the original materials. The merged group keeps the chosen stock’s spare count. Only cuts with matching material, thickness and grain count toward the result. All previous groups remain in History.

**Export side view** is the default for tapered parts. **Sync cuts and STEP files** uses the team's saved outline for each tapered part. CutPilot gets the geometry from the matching CAD model. Changing **Settings → Tapered parts** in a shared assembly updates that assembly and leaves your default for other projects unchanged.

### Tracking progress in Google Sheets

After you sign in to GitHub, CutPilot checks your RU Airborne membership and loads the Google Sheets setup from CutPilot-Config. In **Settings → Google Sheets**, a message confirms when the setup has loaded. Select **Sign in with Google** and choose an account with edit access to the spreadsheet.

In **Team sync → Google Sheets**, link or create a spreadsheet. For GitHub projects, CutPilot saves the spreadsheet ID in `cutpilot-data/production.json`. Use **Share link** for a spreadsheet previously linked only on this computer. Google sign-in and file permissions stay separate from repository access.

When teammates open the repository, CutPilot loads the shared link and connects to matching rows after Google sign-in. Each branch has one visible tab and a hidden cut log. Use **Add assembly to sheet** for a new assembly. Assemblies keep separate counts and comments even when they use the same CAD file. With GitHub cut tracking enabled, the same spreadsheet serves as a report.

To switch spreadsheets, sync pending edits first. Choose **Unlink** and confirm **Unlink for everyone**, then link the new spreadsheet. Teammates pick up the change on the next GitHub check. The old spreadsheet stays in Google Drive. To export a local copy, choose **File → Export tracker as XLSX**.

The CA27 layout freezes the warning, column headings and **Name**. **Laser Cut Ready** scrolls with the other columns. Each gray separator identifies an assembly. The part label links to CAD. In **Required**, **Spare** and **Pieces cut** (C–E), use the dropdown for a one-piece change or type the total. Check **Cut?** to fill the required total plus spares. Extra cuts are preserved. The next sync records the change and restores the automatic exact-match checkbox. To correct a cut count, edit **Pieces cut**.

**Review Comments** stays in Sheets. **Comments** syncs with CutPilot. **Laser Operator(s)** shows the GitHub handle or fallback email captured when recording cuts. Direct edits in Sheets have no verified operator.

Choose existing materials from the color-coded dropdown. Add a new material in CutPilot to make it available on the branch. A material change clears readiness. Choose **Parallel**, **Perpendicular** or **Free** in **Grain Direction**. A change syncs back to CutPilot and clears readiness for that part. Set the reference angle in CutPilot.

With a direct Sheets link, **Split by material** updates the original quantity and adds a row for the new stock with zero completed cuts. Each group has its own cut history.

Changing **Number of sets** with a live link updates **Required** in that assembly on the next sync. For a rib used once per set, two sets require two ribs. **Spare**, **Pieces cut** and manual totals that cannot be divided evenly by the previous set count stay unchanged. GitHub team reports use **Publish** to send the latest project values to Sheets. Preview incoming edits first.

### Units and assembly counts

New trackers, PDF stock folders, PDF properties and cut lists use inches. An eighth-inch sheet appears as 0.125 in. PDFs retain full-size cutting paths. Existing metric trackers and CAD files keep their original units.

When you open a local full assembly, CutPilot checks saved subassemblies on the same repository and branch, including those linked to Sheets. Matching placements get credit once. A second set can cover a mirrored part when the CAD reference, reflected cutting profile, stock and grain match. Review unmatched profiles before recording more cuts. Projects with their own live tracker or GitHub Team sync use their own tracking source.

## Troubleshooting

* **Can't export a part:** Make sure it isn't excluded, has a valid profile and stock selected, and is marked ready. If GitHub has a newer CAD revision, finish preparing that first.
* **Part was automatically excluded:** CutPilot looks for flat parts with through-cuts. Complex 3D geometry or large steps probably need a different process.
* **Counts don't match between two computers:** Check that you're both on the same repo, branch, file, and configuration, that both loaded the team version, and that any source subassemblies have been synced.
* **A teammate cannot open the model without SolidWorks.** Check the repository, branch and assembly path on both computers. On the SolidWorks computer, open the latest assembly and resolve any rebuild warnings. In **Team sync**, use **Share STEP files only** before joining a tracker to keep local cuts and Google Sheets unchanged. Each assembly needs its own export, including the full assembly. On the other computer, reopen the model from GitHub or choose **Check for shared STEP**.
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
