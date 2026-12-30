# Pull request #651: the menu's review pictures

22 pictures of the signed-in menu for issue #642, in Chromium on `next dev`. The data is each
preview's fixture, not a real account. `V2_MONITORING_UI` and `V2_AGENCY_TODAY` are off, as by
default, so the entry under Monitoring reads Changes and Agency's Today is marked coming.

| Pictures                                             | Preview                          | Window                       |
| ---------------------------------------------------- | -------------------------------- | ---------------------------- |
| `menu-open-pro-trial-{390,768}-{light,dark}.png`     | `/v2-preview/screens/dashboard-pro`  | 390 and 768 wide             |
| `menu-open-agency-{390,768}-{light,dark}.png`        | `/v2-preview/screens/agency`         | 390 and 768 wide             |
| `rail-free-1280x900-{light,dark}.png`                | `/v2-preview/screens/dashboard/free` | 1280 by 900                  |
| `rail-pro-trial-1280x{720,800,900}-{light,dark}.png` | `/v2-preview/screens/dashboard-pro`  | 1280 by 720, 800 and 900     |
| `rail-agency-1280x{720,800,900}-{light,dark}.png`    | `/v2-preview/screens/agency`         | 1280 by 720, 800 and 900     |

The open menu's window is made as tall as the menu, so one picture holds all of it. At 390 by 844 and
768 by 1024 the test first scrolls to Log out and checks that it can be pressed. The plan card is
shorter in a 390px window than in a 768px one.

`tests/visual/menu-review.spec.ts` checks and draws them. It writes the files only with
`--update-snapshots=all`, and nothing is compared with them: they are not reference pictures.
