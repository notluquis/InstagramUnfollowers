import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { VNode } from "preact";
import type { ChangeEvent } from "./preact-types";
import "./styles.scss";

import { Typename, UserNode } from "./model/user";
import { Toast } from "./components/Toast";
import { UserCheckIcon } from "./components/icons/UserCheckIcon";
import { UserUncheckIcon } from "./components/icons/UserUncheckIcon";
import {
  DEFAULT_TIME_BETWEEN_SEARCH_CYCLES,
  DEFAULT_TIME_BETWEEN_UNFOLLOWS,
  DEFAULT_TIME_TO_WAIT_AFTER_FIVE_SEARCH_CYCLES,
  DEFAULT_TIME_TO_WAIT_AFTER_FIVE_UNFOLLOWS,
  DEFAULT_USERS_PER_SEARCH_CYCLE,
  FOLLOWERS_PAGE_SAFETY_LIMIT,
  FOLLOWING_PAGE_SAFETY_LIMIT,
  INSTAGRAM_HOSTNAME,
  MAX_CONSECUTIVE_UNFOLLOW_FAILURES,
} from "./constants/constants";
import {
  assertUnreachable,
  fetchFriendshipsPage,
  FriendshipsListKind,
  getCookie,
  getCurrentPageUnfollowers,
  getUsersForDisplay,
  RawFriendshipUser,
  rawFriendshipUserToUserNode,
  sleep,
  unfollowUserUrlGenerator,
} from "./utils/utils";
import { NotSearching } from "./components/NotSearching";
import { State } from "./model/state";
import { Searching } from "./components/Searching";
import { Toolbar } from "./components/Toolbar";
import { Unfollowing } from "./components/Unfollowing";
import { Timings } from "./model/timings";
import { loadTimings, loadWhitelist, saveTimings, saveWhitelist } from "./utils/whitelist-manager";

const LOCAL_PREVIEW_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const isLocalPreview = LOCAL_PREVIEW_HOSTS.has(location.hostname);

const _avatarUrl = (seed: string): string =>
  `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(seed)}&backgroundColor=0f172a,1f2937,312e81&fontFamily=Verdana`;

const _createPreviewUser = (
  id: string,
  username: string,
  fullName: string,
  options: { readonly isPrivate?: boolean; readonly isVerified?: boolean; readonly followsViewer?: boolean } = {},
): UserNode => ({
  id,
  username,
  full_name: fullName,
  profile_pic_url: _avatarUrl(username),
  is_private: options.isPrivate ?? false,
  is_verified: options.isVerified ?? false,
  followed_by_viewer: true,
  follows_viewer: options.followsViewer ?? false,
  requested_by_viewer: false,
  reel: {
    id,
    expiring_at: 0,
    has_pride_media: false,
    latest_reel_media: 0,
    seen: null,
    owner: {
      __typename: Typename.GraphUser,
      id,
      profile_pic_url: _avatarUrl(username),
      username,
    },
  },
});

// Local preview only: `?preview=scanning&count=2000` builds a synthetic result set so the
// scanning UI can be profiled at real-account scale without touching Instagram.
const _getSyntheticUsers = (count: number): readonly UserNode[] => {
  const users: UserNode[] = [];
  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-shuffle so usernames are not already sorted.
    const seed = (i * 7919) % Math.max(count, 1);
    users.push(_createPreviewUser(String(i), `user_${seed.toString(36)}_${i}`, `Preview User ${i}`, {
      isPrivate: i % 5 === 0,
      isVerified: i % 11 === 0,
      followsViewer: i % 3 === 0,
    }));
  }
  return users;
};

const _getStaticPreviewUsers = (): readonly UserNode[] => [
  _createPreviewUser("1", "alina.frames", "Alina Moreno", { isVerified: true }),
  _createPreviewUser("2", "brassandbone", "Theo Walsh", { isPrivate: true }),
  _createPreviewUser("3", "citrus.archive", "Mara Kim", { followsViewer: true }),
  _createPreviewUser("4", "dawnledger", "Jon Bell", { isPrivate: true }),
  _createPreviewUser("5", "elias.market", "Elias Noor", { isVerified: true }),
  _createPreviewUser("6", "fieldnotes.studio", "Nadia Reyes"),
  _createPreviewUser("7", "glint.supply", "Remy Park", { followsViewer: true }),
  _createPreviewUser("8", "harbor.sequence", "Ivy Chen", { isPrivate: true }),
  _createPreviewUser("9", "inkline.daily", "Sofia Grant"),
  _createPreviewUser("10", "juniper.signal", "Cal Reed", { isVerified: true }),
  _createPreviewUser("11", "keystone.labs", "Mina Torres"),
  _createPreviewUser("12", "lowlight.club", "Owen Voss", { isPrivate: true }),
];

const EMPTY_USERS: readonly UserNode[] = [];

const _getPreviewUsers = (): readonly UserNode[] => {
  const count = Number(new URLSearchParams(location.search).get("count"));
  if (Number.isFinite(count) && count > 0) {
    return _getSyntheticUsers(count);
  }
  return _getStaticPreviewUsers();
};

const _previewUsers = isLocalPreview ? _getPreviewUsers() : EMPTY_USERS;
// `?whitelist=N` whitelists the first N previewed accounts, so the cost of the whitelist
// lookup inside getUsersForDisplay shows up in profiling the way it does on a real account.
const _previewWhitelist = ((): readonly UserNode[] => {
  const n = Number(new URLSearchParams(location.search).get("whitelist"));
  return Number.isFinite(n) && n > 0 ? _previewUsers.slice(0, n) : _previewUsers.slice(10, 12);
})();

// pause
let scanningPaused = false;

function pauseScan() {
  scanningPaused = !scanningPaused;
}


function App() {
  const [state, setState] = useState<State>(
    isLocalPreview && new URLSearchParams(location.search).get("preview") === "scanning"
      ? {
        status: "scanning",
        page: 1,
        searchTerm: "",
        currentTab: "non_whitelisted",
        percentage: 100,
        results: _previewUsers,
        selectedResults: _previewUsers.slice(0, 3),
        whitelistedResults: _previewWhitelist,
        filter: {
          showNonFollowers: true,
          showFollowers: false,
          showVerified: true,
          showPrivate: true,
          showWithOutProfilePicture: true,
        },
      }
      : { status: "initial" },
  );

  const [toast, setToast] = useState<{ readonly show: false } | { readonly show: true; readonly text: string }>({
    show: false,
  });

  const [timings, setTimings] = useState<Timings>(() => {
    const storedTimings = loadTimings();
    return {
      timeBetweenSearchCycles: storedTimings?.timeBetweenSearchCycles ?? DEFAULT_TIME_BETWEEN_SEARCH_CYCLES,
      timeToWaitAfterFiveSearchCycles: storedTimings?.timeToWaitAfterFiveSearchCycles ?? DEFAULT_TIME_TO_WAIT_AFTER_FIVE_SEARCH_CYCLES,
      timeBetweenUnfollows: storedTimings?.timeBetweenUnfollows ?? DEFAULT_TIME_BETWEEN_UNFOLLOWS,
      timeToWaitAfterFiveUnfollows: storedTimings?.timeToWaitAfterFiveUnfollows ?? DEFAULT_TIME_TO_WAIT_AFTER_FIVE_UNFOLLOWS,
      usersPerSearchCycle: storedTimings?.usersPerSearchCycle ?? DEFAULT_USERS_PER_SEARCH_CYCLE,
    };
  });

  // Save timings whenever they change
  useEffect(() => {
    saveTimings(timings);
  }, [timings]);


  // The displayed list, the current page and the selected-id set are derived from the same
  // inputs and were previously recomputed 3x per render (once here-equivalent in Searching,
  // twice inside the Toolbar `checked` IIFEs). Compute once, pass down.
  const scanState = state.status === "scanning" ? state : null;
  const selectedResults = state.status === "initial" ? EMPTY_USERS : state.selectedResults;

  // Deliberately split in three: toggling one checkbox only changes `selectedResults`, so it
  // must not re-run the filter or the sort over every scanned account.
  const usersForDisplay = useMemo(
    () => (scanState === null
      ? EMPTY_USERS
      : getUsersForDisplay(scanState.results, scanState.whitelistedResults, scanState.currentTab, scanState.searchTerm, scanState.filter)),
    // Listed field-by-field on purpose: depending on `scanState` itself would recompute the
    // filter on every selection change, which is exactly what this memo exists to avoid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scanState?.results, scanState?.whitelistedResults, scanState?.currentTab, scanState?.searchTerm, scanState?.filter],
  );
  const pageUsers = useMemo(
    () => getCurrentPageUnfollowers(usersForDisplay, scanState?.page ?? 1),
    [usersForDisplay, scanState?.page],
  );
  const { selectedIds, selectedDisplayedCount } = useMemo(() => {
    const ids = new Set(selectedResults.map(u => u.id));
    // Replaces `displayed.every(u => selected.some(s => s.id === u.id))`, which was O(D * S)
    // and short-circuited later the more users were selected — hence the progressive freeze.
    let count = 0;
    for (const user of usersForDisplay) {
      if (ids.has(user.id)) {
        count++;
      }
    }
    return { selectedIds: ids, selectedDisplayedCount: count };
  }, [usersForDisplay, selectedResults]);

  let isActiveProcess: boolean;
  switch (state.status) {
    case "initial":
      isActiveProcess = false;
      break;
    case "scanning":
    case "unfollowing":
      isActiveProcess = state.percentage < 100;
      break;
    default:
      assertUnreachable(state);
  }

  const onScan = async () => {
    if (state.status !== "initial") {
      return;
    }
    if (isLocalPreview) {
      const previewUsers = _previewUsers;
      setState({
        status: "scanning",
        page: 1,
        searchTerm: "",
        currentTab: "non_whitelisted",
        percentage: 100,
        results: previewUsers,
        selectedResults: previewUsers.slice(0, 3),
        whitelistedResults: previewUsers.slice(10, 12),
        filter: {
          showNonFollowers: true,
          showFollowers: false,
          showVerified: true,
          showPrivate: true,
          showWithOutProfilePicture: true,
        },
      });
      return;
    }
    const whitelistedResults = loadWhitelist();
    setState({
      status: "scanning",
      page: 1,
      searchTerm: "",
      currentTab: "non_whitelisted",
      percentage: 0,
      results: [],
      selectedResults: [],
      whitelistedResults,
      filter: {
        showNonFollowers: true,
        showFollowers: false,
        showVerified: true,
        showPrivate: true,
        showWithOutProfilePicture: true,
      },
    });
  };

  const handleScanFilter = (e: ChangeEvent<HTMLInputElement>) => {
    if (state.status !== "scanning") {
      return;
    }
    if (state.selectedResults.length > 0) {
      if (!confirm("Changing filter options will clear selected users")) {
        // Force re-render. Bit of a hack but had an issue where the checkbox state was still
        // changing in the UI even even when not confirming. So updating the state fixes this
        // by synchronizing the checkboxes with the filter statuses in the state.
        setState({ ...state });
        return;
      }
    }
    setState({
      ...state,
      // Make sure to clear selected results when changing filter options. This is to avoid having
      // users selected in the unfollow queue but not visible in the UI, which would be confusing.
      selectedResults: [],
      filter: {
        ...state.filter,
        [e.currentTarget.name]: e.currentTarget.checked,
      },
    });
  };

  const handleUnfollowFilter = (e: ChangeEvent<HTMLInputElement>) => {
    if (state.status !== "unfollowing") {
      return;
    }
    setState({
      ...state,
      filter: {
        ...state.filter,
        [e.currentTarget.name]: e.currentTarget.checked,
      },
    });
  };

  const toggleUser = (newStatus: boolean, user: UserNode) => {
    if (state.status !== "scanning") {
      return;
    }
    if (newStatus) {
      setState({
        ...state,
        selectedResults: [...state.selectedResults, user],
      });
    } else {
      setState({
        ...state,
        selectedResults: state.selectedResults.filter(result => result.id !== user.id),
      });
    }
  };

  // Add/remove a batch of users to the selection, reusing the already-computed `selectedIds`.
  const toggleUsers = (checked: boolean, users: readonly UserNode[]) => {
    if (state.status !== "scanning") {
      return;
    }
    if (checked) {
      const toAdd = users.filter(u => !selectedIds.has(u.id));
      setState({ ...state, selectedResults: [...state.selectedResults, ...toAdd] });
    } else {
      const removedIds = new Set(users.map(u => u.id));
      setState({ ...state, selectedResults: state.selectedResults.filter(u => !removedIds.has(u.id)) });
    }
  };

  const toggleAllUsers = (e: ChangeEvent<HTMLInputElement>) => toggleUsers(e.currentTarget.checked, usersForDisplay);

  // Same as toggleAllUsers, but scoped to the current page.
  const toggleCurrentePageUsers = (e: ChangeEvent<HTMLInputElement>) => toggleUsers(e.currentTarget.checked, pageUsers);

  const onWhitelistUpdate = (updatedWhitelist: readonly UserNode[]) => {
    saveWhitelist(updatedWhitelist);
    if (state.status === "scanning") {
      setState({
        ...state,
        whitelistedResults: updatedWhitelist,
      });
    }
  };

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      // Prompt user if he tries to leave while in the middle of a process (searching / unfollowing / etc..)
      // This is especially good for avoiding accidental tab closing which would result in a frustrating experience.
      if (!isActiveProcess) {
        return;
      }

      // `e` Might be undefined in older browsers, so silence linter for this one.
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      e = e || window.event;

      // `e` Might be undefined in older browsers, so silence linter for this one.
      // For IE and Firefox prior to version 4
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (e) {
        e.returnValue = "Changes you made may not be saved.";
      }

      // For Safari
      return "Changes you made may not be saved.";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isActiveProcess, state]);

  useEffect(() => {
    // Instagram's private following/followers endpoints (see
    // utils/utils.ts) don't expose a reliable total count up front the way
    // the old GraphQL endpoint did, so we can't compute an exact
    // percentage. This gives a smooth, ever-increasing estimate within a
    // phase's share of the progress bar without ever overselling 100%
    // before the phase is actually done.
    const estimatePhaseProgress = (usersFetchedSoFar: number): number =>
      100 * (1 - 1 / (1 + usersFetchedSoFar / 150));

    // Fetches every page of `kind` (following or followers), applying the
    // same pacing/pause/backoff behavior the original single-endpoint scan
    // used, and reports progress within [progressRangeStart, progressRangeEnd]
    // of the overall percentage bar.
    const fetchList = async (
      kind: FriendshipsListKind,
      pageSafetyLimit: number,
      progressRangeStart: number,
      progressRangeEnd: number,
      onPageUsers: (pageUsers: readonly RawFriendshipUser[]) => void,
    ): Promise<boolean> => {
      let maxId: string | undefined;
      let pagesFetched = 0;
      let scrollCycle = 0;
      let totalUsersFetched = 0;

      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      while (true) {
        let page;
        try {
          page = await fetchFriendshipsPage(kind, maxId, timings.usersPerSearchCycle);
        } catch (e) {
          console.error(`Stopping ${kind} scan early:`, e);
          return false;
        }

        const pageUsers = page.users ?? [];
        totalUsersFetched += pageUsers.length;
        onPageUsers(pageUsers);

        setState(prevState => {
          if (prevState.status !== "scanning") {
            return prevState;
          }
          const rangeSize = progressRangeEnd - progressRangeStart;
          return {
            ...prevState,
            percentage: Math.round(progressRangeStart + estimatePhaseProgress(totalUsersFetched) * (rangeSize / 100)),
          };
        });

        const hasMore = Boolean(page.next_max_id) && page.has_more !== false;
        if (!hasMore || pageUsers.length === 0) {
          break;
        }

        pagesFetched += 1;
        if (pagesFetched >= pageSafetyLimit) {
          console.error(`Stopping ${kind} scan early: hit the safety cap of ${pageSafetyLimit} pages with ${totalUsersFetched} users fetched.`);
          return false;
        }
        maxId = page.next_max_id;

        // Pause scanning if user requested so.
        while (scanningPaused) {
          await sleep(1000);
          console.info("Scan paused");
        }

        // Human-like behavior: Micro-pause between fetching chunks
        const microPause = Math.floor(Math.random() * 1500) + 500; // 500ms - 2000ms
        await sleep(microPause);

        // Standard delay between cycles
        await sleep(Math.floor(Math.random() * (timings.timeBetweenSearchCycles - timings.timeBetweenSearchCycles * 0.7)) + timings.timeBetweenSearchCycles);

        scrollCycle++;
        if (scrollCycle > 6) {
          scrollCycle = 0;
          // Variable long sleep to avoid patterns
          const longSleepVar = Math.max(
            0,
            timings.timeToWaitAfterFiveSearchCycles + (Math.random() * 10000 - 5000), // +/- 5 seconds
          );
          setToast({
            show: true,
            text: `Sleeping ${Math.round(longSleepVar / 1000)} seconds to prevent getting temp blocked`,
          });
          await sleep(longSleepVar);
        }
        setToast({ show: false });
      }

      setState(prevState => {
        if (prevState.status !== "scanning") {
          return prevState;
        }
        return {
          ...prevState,
          percentage: progressRangeEnd,
        };
      });

      return true;
    };

    const scan = async () => {
      if (state.status !== "scanning" || isLocalPreview) {
        return;
      }

      // 1. Fetch all accounts you follow.
      // We push directly into followingUsers to avoid allocating new arrays on every page.
      const followingUsers: RawFriendshipUser[] = [];
      const followingCompleted = await fetchList(
        "following",
        FOLLOWING_PAGE_SAFETY_LIMIT,
        0,
        45,
        pageUsers => {
          followingUsers.push(...pageUsers);
        },
      );

      // If following failed completely on the first attempt, don't waste network requests on followers.
      if (!followingCompleted && followingUsers.length === 0) {
        setToast({
          show: true,
          text: "Scan failed: could not load your following list from Instagram.",
        });
        return;
      }

      // 2. Fetch follower IDs only.
      // We only store IDs in a Set<string> and discard the rest of the follower objects
      // immediately to minimize memory usage.
      const followerIds = new Set<string>();
      const followersCompleted = await fetchList(
        "followers",
        FOLLOWERS_PAGE_SAFETY_LIMIT,
        45,
        95,
        pageUsers => {
          for (const user of pageUsers) {
            followerIds.add(String(user.pk_id ?? user.pk));
          }
        },
      );

      const allCompleted = followingCompleted && followersCompleted;

      const results: UserNode[] = followingUsers.map(user =>
        rawFriendshipUserToUserNode(user, followerIds.has(String(user.pk_id ?? user.pk))),
      );

      setState(prevState => {
        if (prevState.status !== "scanning") {
          return prevState;
        }
        return {
          ...prevState,
          percentage: allCompleted ? 100 : prevState.percentage,
          results,
        };
      });

      let toastMessage = "Scanning completed!";
      if (!followingCompleted && !followersCompleted) {
        toastMessage = `Partial scan: loaded ${followingUsers.length} accounts, but scan was interrupted.`;
      } else if (!followersCompleted) {
        toastMessage = "Warning: Followers list was interrupted. Accounts that follow you may appear as non-followers.";
      } else if (!followingCompleted) {
        toastMessage = `Partial scan: loaded ${followingUsers.length} followed accounts before scan stopped.`;
      }

      setToast({
        show: true,
        text: toastMessage,
      });
    };
    scan();
    // Dependency array not entirely legit, but works this way. TODO: Find a way to fix.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status]);

  useEffect(() => {
    const unfollow = async () => {
      if (state.status !== "unfollowing" || isLocalPreview) {
        return;
      }

      const csrftoken = getCookie("csrftoken");
      if (csrftoken === null) {
        throw new Error("csrftoken cookie is null");
      }

      let counter = 0;
      let consecutiveFailures = 0;
      for (const user of state.selectedResults) {
        counter += 1;
        // Fix: Changed from Math.floor to Math.round to ensure progress reaches 100%
        // Math.floor would leave progress at 99% when near completion
        const percentage = Math.round((counter / state.selectedResults.length) * 100);

        // `fetch` only rejects on a network error, so a refused unfollow (429, or a 400 with
        // `feedback_required` when Instagram soft-blocks the account) used to resolve and get
        // logged as a success — while the loop kept posting into an active block for hours.
        let unfollowedSuccessfully = false;
        try {
          const response = await fetch(unfollowUserUrlGenerator(user.id), {
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              "x-csrftoken": csrftoken,
            },
            method: "POST",
            mode: "cors",
            credentials: "include",
          });
          const body = await response.json().catch(() => null);
          // Instagram answers `{"status":"ok"}`; a soft block answers `{"status":"fail",
          // "message":"feedback_required"}`, sometimes with a 200.
          unfollowedSuccessfully = response.ok && (body === null || body.status === "ok");
          if (!unfollowedSuccessfully) {
            throw new Error(`Instagram responded ${response.status} ${JSON.stringify(body)}`);
          }
          consecutiveFailures = 0;
        } catch (e) {
          console.error("unfollow.request", e);
          consecutiveFailures++;
        }

        setState(prevState => {
          if (prevState.status !== "unfollowing") {
            return prevState;
          }
          return {
            ...prevState,
            percentage,
            unfollowLog: [...prevState.unfollowLog, { user, unfollowedSuccessfully }],
          };
        });

        // Stop rather than keep writing into a block that is not going to lift on its own.
        if (consecutiveFailures >= MAX_CONSECUTIVE_UNFOLLOW_FAILURES) {
          setToast({
            show: true,
            text: `Stopped after ${consecutiveFailures} failed unfollows in a row. Instagram is likely blocking the action — wait a few hours before resuming.`,
          });
          return;
        }

        // If unfollowing the last user in the list, no reason to wait.
        if (user === state.selectedResults[state.selectedResults.length - 1]) {
          break;
        }
        await sleep(Math.floor(Math.random() * (timings.timeBetweenUnfollows * 1.2 - timings.timeBetweenUnfollows)) + timings.timeBetweenUnfollows);

        if (counter % 5 === 0) {
          setToast({
            show: true,
            text: `Sleeping ${timings.timeToWaitAfterFiveUnfollows / 60000} minutes to prevent getting temp blocked`,
          });
          await sleep(timings.timeToWaitAfterFiveUnfollows);
        }
        setToast({ show: false });
      }
    };
    unfollow();
    // Dependency array not entirely legit, but works this way. TODO: Find a way to fix.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status]);

  let markup: VNode;
  switch (state.status) {
    case "initial":
      markup = <NotSearching onScan={onScan}></NotSearching>;
      break;

    case "scanning": {
      markup = <Searching
        state={state}
        usersForDisplay={usersForDisplay}
        pageUsers={pageUsers}
        selectedIds={selectedIds}
        handleScanFilter={handleScanFilter}
        toggleUser={toggleUser}
        pauseScan={pauseScan}
        setState={setState}
        scanningPaused={scanningPaused}
        UserCheckIcon={UserCheckIcon}
        UserUncheckIcon={UserUncheckIcon}
      ></Searching>;
      break;
    }

    case "unfollowing":
      markup = <Unfollowing
        state={state}
        handleUnfollowFilter={handleUnfollowFilter}
      ></Unfollowing>;
      break;

    default:
      assertUnreachable(state);
  }

  const showScanWarning = state.status === "scanning" && state.results.length === 0;

  return (
    <main id="main" role="main" className={`iu ${showScanWarning ? "has-scan-warning" : ""}`}>
      <section className="overlay">
        <Toolbar
          state={state}
          setState={setState}
          isActiveProcess={isActiveProcess}
          usersForDisplay={usersForDisplay}
          pageUsers={pageUsers}
          selectedIds={selectedIds}
          selectedDisplayedCount={selectedDisplayedCount}
          toggleAllUsers={toggleAllUsers}
          toggleCurrentePageUsers={toggleCurrentePageUsers}
          setTimings={setTimings}
          currentTimings={timings}
          whitelistedUsers={state.status === "scanning" ? state.whitelistedResults : loadWhitelist()}
          onWhitelistUpdate={onWhitelistUpdate}
        ></Toolbar>

        {markup}

        {toast.show && <Toast show={toast.show} message={toast.text} onClose={() => setToast({ show: false })} />}
      </section>
    </main>
  );
}

if (location.hostname !== INSTAGRAM_HOSTNAME && !isLocalPreview) {
  alert("Can be used only on Instagram routes");
} else {
  document.title = "InstagramUnfollowers";
  document.body.innerHTML = "";
  render(<App />, document.body);
}
