# Backup Policy (DRAFT)

- **Pre-Deploy Mandatory Backup:** Every real deployment runs `create-backup.sh` before modifying the target document root.
- **Naming Convention:** `/home/abhinavb/backups/<main|careers>-backup-<YYYYMMDD-HHMMSS>-<short-sha>.tar.gz` plus `.sha256`.
- **Verification:** `tar -tzf` readability check + `sha256sum` recorded immediately after creation.
- **Retention & Space:** Keep the last 10 timestamped backups per domain plus permanent pre-baseline archives. Abort backup/deploy if free disk drops below 5 GB.
- **Protected Historical Archives:** Never overwrite or delete `main-backup-pre-deployment-20261227-174020.tar.gz`, `careers-backup-pre-deployment-20261227-174020.tar.gz`, `main-backup-pre-p2p3-20261228-121011.tar.gz`, or `careers-backup-pre-p2p3-20261228-121011.tar.gz`.
