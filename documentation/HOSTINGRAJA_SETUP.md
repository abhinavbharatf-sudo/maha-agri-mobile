# HostingRaja cPanel Owner Setup Checklist (DRAFT)

Run these **read-only** checks in your open **cPanel Terminal** (`https://s23495.bom1.stableserver.net:2083`) and record outputs:

```bash
which rsync tar sha256sum ssh
df -h /home/abhinavb
df -i /home/abhinavb
ls -ld /home/abhinavb/public_html /home/abhinavb/careers.abfindiagov.org
```

1. Open **cPanel → SSH Access** and confirm SSH is enabled (note port number).
2. Generate dedicated ed25519 SSH key pair(s) locally — authorize only the **public** key(s) in cPanel; store the **private** key(s) exclusively in GitHub Environment Secrets (`production-main` / `production-careers`).
3. Confirm whether **symlink document roots** are permitted (if unknown, stick to `rsync` allowlist sync into the existing document roots as scripted in `deploy-release.sh`).
4. Never overwrite `/home/abhinavb/careers.abfindiagov.org/.htaccess` MultiPHP directives.
