# Security

## Reporting a problem

Please don't describe it in a public issue. On GitHub, open this repository's **Security** tab and choose **Report a vulnerability**; only the maintainers see it. If that button isn't there, open an issue that says only that you'd like to report a security problem, without details, and a maintainer will set up a private way to talk.

Include the version, what you did, and what someone could do with it. Fixes go into the latest version only.

## What to expect from Point-and-Edit

- The dev server's endpoints read and write your project. They answer only requests from the same computer, refuse other websites, and stay inside the project folder. With `network: true`, other computers need the access token; treat it like a password.
- A build with `production: true` lets anyone who can load the page open Dev Mode. It can't write files, but keep such builds private.
- `createPointEditHandler` has no sign-in or rate limit of its own.
- AI requests send the selected element, its code and your request to the provider you set up.
- Teams decide which tools someone sees. They aren't a security boundary.
