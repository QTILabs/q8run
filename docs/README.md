# Documentation

This directory separates five kinds of information:

- [Guides](guides/README.md) are the user-facing documentation (install, configuration, deployment, nodes, plugins, migration from z8run); they are the source for the future documentation site.
- [Status](status.md) records what is true now and dated changes; it is not a roadmap.
- [Decisions](decisions/) record product choices and their consequences. The [0001 identity ADR](decisions/0001-identity-oauth-oidc.md) and [0002 plugin/connector ADR](decisions/0002-generic-connectors-and-capability-plugins.md) are accepted.
- [Integration contracts](integration/CONNECTOR_CONTRACT.md) define generic connector behavior and wire details.
- [Verified knowledge](knowledge/README.md) records current behavior with source paths and verification dates.

Future behavior is labeled **proposed** until its decision is accepted and the implementation exists. All ADRs 0001–0025 are accepted. Do not treat a proposal as a current capability.
