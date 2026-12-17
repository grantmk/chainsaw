// What a new server does on its first boot (docs/adr/0047): a `deploy` user only the deploy key
// opens, in the docker group (Kamal deploys as it), no root or password logins, Docker, unattended
// upgrades and ufw. The provider's firewall is the one that counts: Docker publishes ports past ufw.

export const DEPLOY_USER = "deploy";

export function cloudInit(publicKey: string): string {
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( \S+)?$/.test(publicKey.trim())) {
    throw new Error("cloudInit needs an ssh-ed25519 public key on one line.");
  }
  return [
    "#cloud-config",
    "package_update: true",
    "package_upgrade: true",
    "packages: [ufw, unattended-upgrades, curl]",
    "groups: [docker]",
    "users:",
    `  - name: ${DEPLOY_USER}`,
    "    groups: [docker, sudo]",
    "    shell: /bin/bash",
    // The docker group already amounts to root; sudo adds nothing an attacker with the key lacks.
    '    sudo: "ALL=(ALL) NOPASSWD:ALL"',
    "    lock_passwd: true",
    "    ssh_authorized_keys:",
    `      - ${publicKey.trim()}`,
    "disable_root: true",
    "ssh_pwauth: false",
    "write_files:",
    "  - path: /etc/ssh/sshd_config.d/10-chainsaw.conf",
    "    content: |",
    "      PermitRootLogin no",
    "      PasswordAuthentication no",
    "      KbdInteractiveAuthentication no",
    "runcmd:",
    "  - curl -fsSL https://get.docker.com | sh",
    "  - ufw default deny incoming",
    "  - ufw default allow outgoing",
    "  - ufw allow 22/tcp",
    "  - ufw allow 80/tcp",
    "  - ufw allow 443/tcp",
    "  - ufw --force enable",
    "  - systemctl enable --now unattended-upgrades",
    "  - systemctl restart ssh",
    "",
  ].join("\n");
}
