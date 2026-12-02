# Sprint 4 — Class Diagram (Visibility and Access Control)

```mermaid
classDiagram
    class DashboardService {
        <<service>>
        +get_dashboard(db: AsyncSession, team_id: UUID, freshness_window: timedelta): DashboardResponse
        +get_monitor_health(db: AsyncSession, monitor_id: UUID): String
        +derive_monitor_status(last_checked_at: DateTime, open_incident_id: UUID): String
    }

    class DashboardResponse {
        <<schema>>
        +summary: DashboardSummary
        +monitors: List~DashboardMonitorItem~
    }

    class DashboardSummary {
        <<schema>>
        +total_monitors: Integer
        +healthy_monitors: Integer
        +failing_monitors: Integer
        +unknown_monitors: Integer
        +open_incidents: Integer
    }

    class DashboardMonitorItem {
        <<schema>>
        +id: UUID
        +name: String
        +status: String
        +latest_response_time_ms: Integer
    }

    class RBACDependency {
        <<control>>
        +get_team_context(current_user: User, db: AsyncSession): TeamContext
        +require_role(allowed_roles: List~TeamRole~): Callable
    }

    class TeamService {
        <<service>>
        +list_team_members(db: AsyncSession, team_id: UUID): List~TeamMemberResponse~
        +add_team_member(db: AsyncSession, team_id: UUID, email: str, role: TeamRole): TeamMemberResponse
        +update_member_role(db: AsyncSession, team_id: UUID, user_id: UUID, new_role: TeamRole): TeamMemberResponse
        +prevent_last_admin_demotion(db: AsyncSession, team_id: UUID, user_id: UUID): void
    }

    class TeamContext {
        <<dataclass>>
        +user: User
        +team: Team
        +role: TeamRole
    }

    class TeamMembership {
        <<entity>>
        +id: UUID
        +user_id: UUID
        +team_id: UUID
        +role: TeamRole
        +created_at: DateTime
    }

    class TeamRole {
        <<enumeration>>
        admin
        operator
        read_only
    }

    DashboardService ..> DashboardResponse : builds
    DashboardResponse "1" --> "1" DashboardSummary : contains
    DashboardResponse "1" --> "0..*" DashboardMonitorItem : contains
    RBACDependency ..> TeamContext : returns
    RBACDependency ..> TeamMembership : queries
    TeamService ..> TeamMembership : manages
    TeamContext "1" --> "1" TeamRole : holds
    TeamMembership "1" --> "1" TeamRole : assigns
```
