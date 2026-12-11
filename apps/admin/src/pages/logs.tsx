import { BadgeField } from "@/components/admin/badge-field";
import { DataTable } from "@/components/admin/data-table";
import { DateField } from "@/components/admin/date-field";
import { List } from "@/components/admin/list";
import { SearchInput } from "@/components/admin/search-input";

export function EmailList() {
  return (
    <List
      filters={[<SearchInput key="q" source="q" alwaysOn placeholder="Address" />]}
      sort={{ field: "createdAt", order: "DESC" }}
      exporter={false}
    >
      <DataTable bulkActionButtons={false} rowClick={false}>
        <DataTable.Col source="createdAt" label="When">
          <DateField source="createdAt" showTime />
        </DataTable.Col>
        <DataTable.Col source="to" />
        <DataTable.Col source="template" disableSort />
        <DataTable.Col source="status">
          <BadgeField source="status" />
        </DataTable.Col>
        <DataTable.Col source="error" disableSort />
        <DataTable.Col source="requestId" label="Request ID" disableSort />
      </DataTable>
    </List>
  );
}

export function AuditList() {
  return (
    <List
      title="Audit log"
      filters={[<SearchInput key="q" source="q" alwaysOn placeholder="Action, target or admin" />]}
      sort={{ field: "createdAt", order: "DESC" }}
      exporter={false}
    >
      <DataTable bulkActionButtons={false} rowClick={false}>
        <DataTable.Col source="createdAt" label="When">
          <DateField source="createdAt" showTime />
        </DataTable.Col>
        <DataTable.Col source="actorEmail" label="Admin" disableSort />
        <DataTable.Col source="action" />
        <DataTable.Col source="targetId" label="Target" disableSort />
        <DataTable.Col source="requestId" label="Request ID" disableSort />
      </DataTable>
    </List>
  );
}
