import { Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";
import { CopyPathButton } from "./CopyPathButton";

export const DataRootPath = () => {
  const { t } = useI18n();
  const [dataRoot, setDataRoot] = useState("~/.config/agentenv-manager");
  useEffect(() => {
    let active = true;
    void window.agentEnv.readDataRoot()
      .then((path) => {
        if (active) setDataRoot(path);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="settings-data-location">
      <span className="settings-data-location__icon" aria-hidden="true">
        <Folder size={18} strokeWidth={2} />
      </span>
      <span className="settings-data-location__copy">
        <strong>{t("Data folder")}</strong>
        <code className="settings-data-path" data-ui-overflow-detail="true" title={dataRoot}>
          {dataRoot}
        </code>
      </span>
      <CopyPathButton label={t("Copy data folder path")} path={dataRoot} />
    </div>
  );
};
