# Deployment Guide (Cloud Service)

## is it safe? (Security)
**Yes, it is very safe.**
When you upload your code to a cloud service (like Render, Glitch, Heroku):
1.  The program runs on **their servers**, not on your computer.
2.  Players connect to that cloud server, not to your home network.
3.  Your personal PC is completely separated from the game once deployed. Even if someone "hacks" the game server, they are hacking the cloud company's container, not your computer.

## Recommended Service: Render (Free Tier)
Render is a modern cloud provider with a generous free tier for web services.

### Prerequisites in this project
I have already configured the necessary files (`package.json`, `server.js`).
-   **Port**: The server uses `process.env.PORT`, which is required for cloud hosting.
-   **Start Script**: `npm start` runs `node server.js`.

### Steps to Deploy

#### Method A: If you have GitHub
1.  Create a new repository on GitHub.
2.  Push this code to that repository.
3.  Go to [dashboard.render.com](https://dashboard.render.com).
4.  Click **"New +"** -> **"Web Service"**.
5.  Connect your GitHub repository.
6.  Settings (Verify carefully!):
    *   **Name**: 好きな名前（URLになります）
    *   **Region**: どこでもOK（Oregonなど）
    *   **Root Directory**: **空欄（何も書かない）**
    *   **Runtime**: **Node** (もしElixirなどになっていたら変更してください！)
    *   **Build Command**: `npm install` (もし `mix phx.digest` などと書かれていたら消して上書き！)
    *   **Start Command**: `npm start`
    *   **Instance Type**: `Free`
7.  Click **"Create Web Service"**.
8.  Wait a few minutes. You will get a URL like `https://chinchiro-game.onrender.com`. Share this!

#### Detailed Git Instructions (for "Pushing Code")
If you are not sure how to "push", follow these steps in your VS Code terminal:

0.  **Configure your name and email** (Only if you see "Please tell me who you are"):
    ```bash
    git config --global user.email "you@example.com"
    git config --global user.name "Your Name"
    ```
    *(Replace with your actual email and name. This is just for logging history.)*

1.  **Navigate to the correct folder**:
    (Make sure you are in the project folder, not your home folder!)
    ```bash
    cd .gemini/antigravity/scratch/chinchiro-multiplayer
    ```

2.  **Initialize Git**:
    ```bash
    git init
    ```
3.  **Add all files**:
    ```bash
    git add .
    ```
3.  **Commit (Save) your changes**:
    ```bash
    git commit -m "Initial commit"
    ```
4.  **Connect to your GitHub Repository**:
    *(Replace `<YOUR_REPO_URL>` with the URL from the page after you created the repo, e.g., `https://github.com/yourname/chinchiro.git`)*
    ```bash
    git branch -M main
    git remote add origin <YOUR_REPO_URL>
    ```
5.  **Push (Upload)**:
    ```bash
    git push -u origin main
    ```
    *(You may be asked to sign in to GitHub here)*

#### Method B: Glitch (Easiest, No Git required)
1.  Go to [glitch.com](https://glitch.com).
2.  Click **"New Project"** -> **"Import from GitHub"** (if you have it) OR **"glitch-hello-node"**.
3.  If starting fresh, copy-paste Please enter the commit message for your changes. Lines starting
# with '#' will be ignored, and an empty message aborts the commit.the contents of:
    -   `server.js`
    -   `package.json`
    -   `public/index.html`
    -   `public/game.js`
    -   `public/style.css`
    -   `public/audio.js`
    into the corresponding files on Glitch.
4.  It runs automatically! Click **"Share"** -> **"Live Site"** to get the URL.

## Important Note
-   **Free Tier Limitations**: On Render's free tier, the server will "sleep" after 15 minutes of inactivity. The next time someone opens the URL, it might take 30-50 seconds to wake up. This is normal.
