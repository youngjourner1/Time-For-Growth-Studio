<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Pipeline runs server-side: startBackground marks a project running and a once-a-minute scheduled tick (/api/public/hooks/pipeline-tick) advances it step by step under a lock; the browser only polls progress. Why: production must continue when the browser is closed.
