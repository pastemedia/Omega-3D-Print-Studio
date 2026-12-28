# Record a physical printer trial

Use this optional Windows workflow to compare repeat prints of one reviewed job against criteria chosen before the trial. It records operator observations and checks file identity. It never sends commands to a printer. A result within criteria applies only to the recorded setup. It does not certify a machine, prove which files were used or confirm that observations are true.

## Prepare

1. Use a trusted matching checkout with Node 24 and dependencies installed with `npm ci`. Follow [Windows publisher verification](../../README.md#windows-publisher-verification) first. Keep the approved publisher fingerprint in `OMEGA_PUBLISHER_SHA256`. Test-signed preview installers cannot pass this step.
2. Make a new private trial folder outside the repository. Copy [plan.json](plan.json) and [runs.json](runs.json) there. Use UTF-8. Keep file names unchanged.
3. Fill in the plan. Use the exact native printer name from the candidate’s printer-checks.json. Record a local machine identifier, firmware version, material including batch, and measuring instrument. Set repeats to an integer from 2 to 1000. Enter the three nominal dimensions of the test part in X, Y, Z order. Set positive limits for absolute error and repeat spread in millimetres from your application requirements. Each must be smaller than the smallest nominal dimension.
4. Save the exact final configuration and print file in the trial folder. Use independently reviewed production settings. **Never use repository fixtures or synthetic test output on hardware.** The recorder checks content and file hashes. It cannot establish file provenance or prove that a job is safe to print.

| Technology | Configuration | Job |
| --- | --- | --- |
| Native filament | profile.ini, single exported PrusaSlicer configuration including job overrides | job.gcode |
| Prusa SL1 | settings.json | job.sl1 |
| Prusa SL1S SPEED | settings.json | job.sl1s |

### File inspection

For filament use an annotated text export with its original PrusaSlicer configuration footer, up to 192 MB. The recorder checks printer identity, startup and shutdown text, nozzle sizes, configured filament diameters, nominal height and any explicit first layer height. It reviews deposited paths, applies active tool limits and rejects upload holds. The checks do not compare every slicer option, verify arbitrary firmware macros or reproduce optional measured print-head clearance checks. Inspect warnings and the original Omega preview.

For resin, include the following values in settings.json and retain any other effective settings.

| Field | Meaning |
| --- | --- |
| printer | Exact selected model |
| normal, bottom | Normal and initial exposure in seconds |
| step | Layer height in mm |
| fade | Integer fade layer count |
| trees | Boolean for branching supports and pad |
| modelHeightMm | Optional highest model Z before supports. Defaults to the third nominal dimension. |

The recorder checks the archive against the expected model, screen, exposure, support settings and height. It scans every layer for damaged masks, blank layers and island candidates. Resolve flagged layers before starting a trial. Archives are limited to 256 MB. The scan cannot prove support strength, geometry identity or print success.

### Filament job dimensions

By default the recorder compares the estimated model path spans in X and Y and the highest deposited model Z with nominalMm. Use one part in its measurement orientation for a direct comparison. If a planned rotation, multi-part layout, raft or scale compensation changes the expected envelope, enter its independently calculated dimensions as three positive millimetre values in expectedPathMm before preparation. Keep nominalMm for the actual precision measurements. Do not copy the detected size into the plan to clear a mismatch.

The coarse check allows one maximum model bead width in X and Y, one nominal layer in Z and 0.001 mm for rounding. It ignores travel, skirt, supports and purge paths by feature annotation. Missing model annotations prevent preparation. This check cannot distinguish parts with the same bounds or verify the detailed shape.

### Resin mask dimensions

The recorder compares the combined X and Y mask span against nominalMm. For a rotated, compensated or multi-part layout, specify the independently planned envelope in expectedPathMm. Its third value is the model height before supports unless settings.json specifies modelHeightMm. This override affects the archive height check only. The recorder still compares physical measurements against nominalMm.

Omega counts pixels at least 50% bright, includes both edge pixels and allows two pixels of rounding per axis. For a branching support job, the first 7 mm are excluded from this size estimate. Support branches above that point are still visible in the mask. Inspect any discrepancy before proceeding. Do not use this estimate as a physical tolerance or proof of geometry identity.

Both stages use schema 4 trial records. Earlier baselines lack resin size results. Preserve prior records with the matching checkout and start any new trial in a fresh folder.

Close Omega and use the separate installed application folder and schema 3 release directory. Both stages compare the installed files with the candidate and verify the application and uninstaller signatures. From the repository root run the following in PowerShell.

```powershell
$candidate = Read-Host 'Verified Windows candidate directory'
$installed = Read-Host 'Installed Windows application directory'
$trial = Read-Host 'New private trial directory'
./printer-trial.ps1 prepare -Directory $candidate -TrialDirectory $trial -InstalledDirectory $installed
```

Keep the resulting baseline.json in trusted storage alongside the original files. The baseline records SHA-256 hashes for the acceptance record, installer, plan, configuration and job. It is unsigned. Anyone able to replace the entire evidence set could alter it. Never run trial.mjs directly for acceptance because the Windows wrapper supplies the publisher and package verification.

## Record and review

Follow your approved print and inspection procedure. Enter one object in runs.json per attempt. Use a unique ID, operator identifier, notes and true or false for completed. Set heatersOff for filament or exposureStopped for resin from actual observation. Leave the irrelevant field null. For a completed print record three positive dimensions in X, Y, Z order. Use the same instrument and measurement locations on each part. For an incomplete print leave measuredMm null.

If a trial must stop, retain the failed attempt. Do not restart a printer to fill the planned count. A partial series with at least one attempt can be reviewed. Missing observations must be resolved before evaluation.

```powershell
./printer-trial.ps1 review -Directory $candidate -TrialDirectory $trial -InstalledDirectory $installed
```

The review verifies the candidate again and compares all baseline hashes. Any mismatch stops review. A completed assessment writes review.json with the original inputs, observations, maximum absolute error and largest minus smallest dimension on each axis. A stopped series, failed print, failed shutdown observation or exceeded limit produces outside-criteria and a PowerShell error after saving the review. Equality to a limit is allowed. Less than two measurements leave spread undefined. These are simple repeatability checks with no statistical confidence claim.

Keep all records private. Existing baseline and review files are never overwritten. Use a new directory after any change to the plan, settings, job or candidate.

## Compare with a reference slicer

Before preparation, add a reference object to the existing plan.json. Replace these example values with the actual slicer, version, specimen identifier and controlled conditions.

```json
{
  "reference": {
    "slicer": "PrusaSlicer",
    "version": "2.9.8",
    "specimen": "Calibration cube revision 3",
    "conditions": "Same spool, nozzle, orientation, layer height and cooling time. Alternate job order."
  }
}
```

Use the same source geometry, machine, firmware, material lot, instrument and measurement procedure for both groups. For resin, match washing, curing and time before measurement. Retain original settings and jobs. Independently inspect the reference job using the appropriate printer software. Put a byte-for-byte copy in the trial folder as reference.job. Omega records its SHA-256 during preparation and rejects a file identical to the Omega job. It cannot check reference commands, verify matched conditions or authenticate operator observations.

Use the usual prepare and review commands. The planned repeat count applies to each group. Record Omega attempts in runs.json and reference attempts in reference-runs.json using the same fields and distinct attempt IDs across both groups. If testing stops before one group starts, use [] for that group. Never resume unsafe testing to finish a comparison.

In review.json, omegaOutcome and comparison.reference.outcome show separate results. Either group missing criteria fails the combined review. For each axis, comparison.deltaMm subtracts the reference maximum absolute error and spread from the corresponding Omega values. For example, errors of 0.12 and 0.08 mm give +0.04 mm, meaning Omega had the larger worst error. Incomplete runs or failed shutdown observations suppress deltas. These statistics describe this sample only.

## Account for measurement error

Before preparing a trial, optionally add `"measurementBoundMm": 0.02` to the top level of plan.json. Use a documented upper bound on absolute error for each reading under the actual measurement conditions. The example assumes ±0.02 mm. Instrument display resolution alone cannot establish that bound. Use the same bound for all axes and both groups. Omitting the field retains the original point-value checks.

For a nominal 20 mm cube with a 0.20 mm tolerance, a 20.19 mm reading gives an error range of 0.17–0.21 mm. The review reports an inconclusive tolerance check because that range crosses the limit. The spread between two readings can change by twice the bound, since the endpoints can move in opposite directions. Error and spread ranges stop at zero on the low side.

A range entirely above its limit is a definite failure. A range touching the limit from below passes. Inconclusive checks hold the trial outside criteria and identify the affected axis in issues. Retain that review and resolve measurement uncertainty before claiming conformity.

For paired trials, maxErrorRange and spreadRange in each deltaMm entry give conservative bounds on Omega minus reference. A range containing zero leaves the ordering unresolved. These are worst-case bounds under the supplied assumption. They do not estimate statistical confidence or variation across future prints.
