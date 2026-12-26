import { T, Var } from "gt-react";

import { FORK_URL, UPSTREAM_APP_NAME } from "../../forkBrand";
import { SproutBrand } from "../SproutBrand";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

export function SproutAbout() {
  return (
    <SettingsRow
      title={<SproutBrand className="h-5" />}
      description={
        <T>
          An unofficial fork of <Var>{UPSTREAM_APP_NAME}</Var>. Not affiliated with, endorsed by, or
          maintained by T3 Tools, Inc.
        </T>
      }
      control={
        <Button
          size="sm"
          variant="outline"
          render={<a href={FORK_URL} target="_blank" rel="noreferrer noopener" />}
        >
          <T>View source</T>
        </Button>
      }
    />
  );
}
