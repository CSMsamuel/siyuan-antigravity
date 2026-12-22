import type { SettingsManager } from "../settings/SettingsManager";
import { isElectronDesktop, loadNodeModules, resolveAgyBinary } from "./nodeRuntime";
import { type AccountQuotaSnapshot, parseAgyUsageJson } from "./quotaFormat";

export * from "./quotaFormat";

/**
 * Executes `agy usage --json` in the background without touching the active conversation.
 */
export async function fetchAccountQuota(
  settingsManager: SettingsManager,
): Promise<AccountQuotaSnapshot> {
  if (!isElectronDesktop()) {
    throw new Error("仅思源桌面端支持查询本机 agy 额度。");
  }
  const { cp } = loadNodeModules();
  const agyBin = resolveAgyBinary(settingsManager.get().agyPath);

  return new Promise<AccountQuotaSnapshot>((resolve, reject) => {
    cp.execFile(
      agyBin,
      ["usage", "--json"],
      {
        windowsHide: true,
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || err.message || "").trim();
          reject(new Error(`查询额度失败：${detail}`));
          return;
        }
        try {
          resolve(parseAgyUsageJson(String(stdout || "")));
        } catch (parseErr: any) {
          reject(new Error(`解析额度数据失败：${parseErr?.message || parseErr}`));
        }
      },
    );
  });
}
