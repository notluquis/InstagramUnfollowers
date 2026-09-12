import { useState } from "preact/hooks";
import type { ChangeEvent, CSSProperties } from "../preact-types";
import { State } from "../model/state";
import { assertUnreachable, copyListToClipboard, exportToCSV, exportToJSON } from "../utils/utils";
import { SettingMenu } from "./SettingMenu";
import { SettingIcon } from "./icons/SettingIcon";
import { Timings } from "../model/timings";
import { Logo } from "./icons/Logo";
import { UserNode } from "../model/user";

interface ToolBarProps {
  isActiveProcess: boolean;
  state: State;
  setState: (state: State) => void;
  usersForDisplay: readonly UserNode[];
  pageUsers: readonly UserNode[];
  selectedIds: ReadonlySet<string>;
  selectedDisplayedCount: number;
  toggleAllUsers: (e: ChangeEvent<HTMLInputElement>) => void;
  toggleCurrentePageUsers: (e: ChangeEvent<HTMLInputElement>) => void;
  currentTimings: Timings;
  setTimings: (timings: Timings) => void;
  whitelistedUsers: readonly UserNode[];
  onWhitelistUpdate: (users: readonly UserNode[]) => void;
}

export const Toolbar = ({
  isActiveProcess,
  state,
  setState,
  usersForDisplay,
  pageUsers,
  selectedIds,
  selectedDisplayedCount,
  toggleAllUsers,
  toggleCurrentePageUsers,
  currentTimings,
  setTimings,
  whitelistedUsers,
  onWhitelistUpdate,
}: ToolBarProps) => {

  const [setingMenu, setSettingMenu] = useState(false);

  // Both checkboxes used to recompute the whole display list inline and then run
  // `displayed.every(u => selected.some(...))` — O(D * S) per render. Now O(page) and O(1).
  const allDisplayedSelected = usersForDisplay.length > 0 && selectedDisplayedCount === usersForDisplay.length;
  const allPageSelected = pageUsers.length > 0 && pageUsers.every(u => selectedIds.has(u.id));

  return (
    <header className="app-header">
      {state.status === "scanning" && state.results.length === 0 && (
        <div className="scan-warning-banner" role="status">
          <span>⚠️ Accounts will not appear until the scan finishes or nears completion.</span>
        </div>
      )}
      {isActiveProcess && (
        <div
          className="progressbar"
          style={{ '--progress-width': `${state.status !== 'initial' ? state.percentage : 0}%` } as CSSProperties}
        />
      )}
      <div className="app-header-content">
        <div
          className="logo"
          onClick={() => {
            if (isActiveProcess) {
              // Avoid resetting state while active process.
              return;
            }
            switch (state.status) {
              case "initial":
                if (confirm("Go back to Instagram?")) {
                  location.reload();
                }
                break;

              case "scanning":
              case "unfollowing":
                setState({
                  status: "initial",
                });
            }
          }}
        >
          <Logo />
          <div className="logo-text">
            <span>Instagram</span>
            <span>Unfollowers</span>
          </div>
        </div>
        <div className="toolbar-actions">
          <button
            className="copy-list"
            onClick={() => {
              switch (state.status) {
                case "scanning":
                  return copyListToClipboard(usersForDisplay);
                case "initial":
                case "unfollowing":
                  return;
                default:
                  assertUnreachable(state);
              }
            }}
            disabled={state.status === "initial"}
          >
            Copy
          </button>
          <button
            className="copy-list"
            title="Export to JSON"
            onClick={() => {
              if (state.status === "scanning") {
                exportToJSON(usersForDisplay);
              }
            }}
            disabled={state.status !== "scanning"}
          >
            JSON
          </button>
          <button
            className="copy-list"
            title="Export to CSV"
            onClick={() => {
              if (state.status === "scanning") {
                exportToCSV(usersForDisplay);
              }
            }}
            disabled={state.status !== "scanning"}
          >
            CSV
          </button>
          <button
            className="icon-button"
            type="button"
            title="Settings"
            onClick={() => { setSettingMenu(true); }}
          >
            <SettingIcon />
          </button>
        </div>
        <div className="toolbar-search">
          <input
            type="text"
            className="search-bar"
            placeholder="Search users"
            disabled={state.status === "initial"}
            value={state.status === "initial" ? "" : state.searchTerm}
            onChange={e => {
              switch (state.status) {
                case "initial":
                  return;
                case "scanning":
                  return setState({
                    ...state,
                    searchTerm: e.currentTarget.value,
                  });
                case "unfollowing":
                  return setState({
                    ...state,
                    searchTerm: e.currentTarget.value,
                  });
                default:
                  assertUnreachable(state);
              }
            }}
          />
          {state.status === "scanning" && (
            <label className="select-toggle">
              <input
                title="Select all on this page"
                type="checkbox"
                // Avoid allowing selection while the scan is incomplete and the visible result set is still moving.
                disabled={state.percentage < 100}
                checked={allPageSelected}
                className="toggle-all-checkbox"
                onChange={toggleCurrentePageUsers}
              />
              Page
            </label>
          )}
          {state.status === "scanning" && (
            <label className="select-toggle">
              <input
                title="Select all"
                type="checkbox"
                // Avoid allowing selection while the scan is incomplete and the visible result set is still moving.
                disabled={state.percentage < 100}
                checked={allDisplayedSelected}
                className="toggle-all-checkbox"
                onChange={toggleAllUsers}
              />
              All
            </label>
          )}
        </div>
      </div>
      {(setingMenu) &&
        <SettingMenu
          setSettingState={setSettingMenu}
          currentTimings={currentTimings}
          setTimings={setTimings}
          whitelistedUsers={whitelistedUsers}
          onWhitelistUpdate={onWhitelistUpdate}
        ></SettingMenu>
      }

    </header>
  );
};
