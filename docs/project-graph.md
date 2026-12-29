# Project graph

```mermaid
flowchart TB
  shared[(shared)]

  subgraph pre [preload]
    preload[bridge]
  end

  subgraph mainBox [main]
    mIndex[index]
    mWindow[window]
    mIpc[ipc]
    subgraph chatBox [main/chat]
      mAgent[agent]
      mTools[tools]
      mSession[session]
      mManager[manager]
      mPrompts[prompts]
    end
    mInstr[instructions]
    mStore[store]
    mGit[git]
    mGh[github]
    mJira[jira]
    mClick[clickup]
    mCursor[cursor]
    mMd[markdown]
    mSender[sender-policy]
  end

  subgraph rend [renderer]
    rMain[main.tsx]
    rApp[App]
    rScreen[app]
    rState[state]
    rSide[sidebar]
    rChat[chat]
    rSetup[setup]
    rAgents[agents]
    rInstr[instructions]
    rJira[jira]
    rClick[clickup]
    rGh[github]
    rMd[markdown]
  end

  preload --> shared

  mIndex --> mWindow
  mIndex --> mIpc
  mIndex --> mManager
  mIndex --> mAgent
  mIndex --> mInstr
  mIndex --> mStore
  mIndex --> mGh
  mIndex --> mJira
  mIndex --> mClick
  mIndex --> shared
  mIpc --> mManager
  mIpc --> mSession
  mIpc --> mInstr
  mIpc --> mStore
  mIpc --> mGh
  mIpc --> mJira
  mIpc --> mClick
  mIpc --> mCursor
  mIpc --> mMd
  mIpc --> mSender
  mIpc --> shared
  mManager --> mSession
  mManager --> mTools
  mManager --> mPrompts
  mManager --> mAgent
  mManager --> mInstr
  mManager --> mStore
  mManager --> mGit
  mManager --> shared
  mSession --> mAgent
  mSession --> mStore
  mSession --> mPrompts
  mSession --> mInstr
  mSession --> shared
  mTools --> mAgent
  mTools --> shared
  mAgent --> mTools
  mAgent --> shared
  mPrompts --> shared
  mInstr -.-> mManager
  mInstr --> shared
  mStore -.-> mInstr
  mStore --> shared
  mGh --> mStore
  mGh --> shared
  mJira --> mStore
  mJira --> shared
  mClick --> mStore
  mClick --> shared
  mCursor --> mMd
  mCursor --> shared
  mMd --> shared
  mSender --> shared

  rMain --> rApp
  rMain --> rMd
  rApp --> rScreen
  rApp --> rState
  rApp --> rChat
  rScreen --> rState
  rScreen --> rSide
  rScreen --> rChat
  rScreen --> rSetup
  rScreen --> rAgents
  rScreen --> rInstr
  rScreen --> rJira
  rScreen --> rClick
  rScreen --> rGh
  rScreen --> shared
  rState --> shared
  rSide --> rChat
  rSide --> rState
  rChat --> rState
  rChat --> rMd
  rChat --> rSetup
  rChat --> shared
  rSetup -.-> rChat
  rSetup --> rState
  rSetup --> shared
  rAgents --> rInstr
  rAgents --> rSetup
  rAgents --> shared
  rInstr --> rChat
  rInstr --> rSetup
  rInstr --> rMd
  rInstr --> rState
  rInstr --> shared
  rJira --> shared
  rClick --> rJira
  rClick --> shared
  rGh --> rJira
  rGh --> rState
  rGh --> shared
  rMd --> shared
```
