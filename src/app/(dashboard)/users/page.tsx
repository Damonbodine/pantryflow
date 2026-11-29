"use client";

export const dynamic = "force-dynamic";

import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";
import { useAuthedQuery } from "@/hooks/use-authed-query";
import { useToast } from "@/hooks/use-toast";
import { RoleGuard } from "@/components/auth/RoleGuard";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Role = "Admin" | "PantryManager" | "VolunteerLead" | "Volunteer" | "ClientServices";

const ROLES: { value: Role; label: string }[] = [
  { value: "Admin", label: "Admin" },
  { value: "PantryManager", label: "Pantry Manager" },
  { value: "VolunteerLead", label: "Volunteer Lead" },
  { value: "Volunteer", label: "Volunteer" },
  { value: "ClientServices", label: "Client Services" },
];

const selectClass =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function errorMessage(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const match = message.match(/[A-Z_]+: (.*)/);
  return match ? match[1] : message;
}

function UsersAdmin() {
  const { toast } = useToast();
  const currentUser = useAuthedQuery(api.users.getCurrentUser);
  const users = useAuthedQuery(api.users.list, {});
  const locations = useAuthedQuery(api.locations.list, { isActive: true });
  const addToMyOrganization = useMutation(api.users.addToMyOrganization);
  const updateRole = useMutation(api.users.updateRole);
  const setActive = useMutation(api.users.setActive);

  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState<Role>("Volunteer");
  const [adding, setAdding] = useState(false);

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      toast({ title: success });
    } catch (err) {
      toast({ title: "Couldn't save", description: errorMessage(err), variant: "destructive" });
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setAdding(true);
    await run(async () => {
      await addToMyOrganization({ email: email.trim(), role: newRole });
      setEmail("");
    }, "User added");
    setAdding(false);
  }

  function toggleLocation(userId: Id<"users">, role: Role, current: Id<"locations">[], locationId: Id<"locations">) {
    const next = current.includes(locationId)
      ? current.filter((id) => id !== locationId)
      : [...current, locationId];
    return run(() => updateRole({ id: userId, role, assignedLocationIds: next }), "Locations updated");
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Users</h1>
        <p className="text-sm text-muted-foreground">
          Give people access, set their role, and assign Pantry Managers to locations.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add someone</CardTitle>
          <CardDescription>
            Ask them to sign in to PantryFlow once, then enter the email they signed in with.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-2">
            <Input
              type="email"
              placeholder="name@example.org"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="max-w-xs"
            />
            <select
              className={selectClass}
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as Role)}
              aria-label="Role"
            >
              {ROLES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" disabled={adding || !email.trim()}>
              Add and activate
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>People in your organization</CardTitle>
        </CardHeader>
        <CardContent>
          {users === undefined ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Locations</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => {
                  const isSelf = currentUser?._id === u._id;
                  const assigned = u.assignedLocationIds ?? [];
                  return (
                    <TableRow key={u._id}>
                      <TableCell className="font-medium">{u.name}</TableCell>
                      <TableCell>{u.email}</TableCell>
                      <TableCell>
                        <select
                          className={selectClass}
                          value={u.role}
                          disabled={isSelf}
                          aria-label={`Role for ${u.name}`}
                          onChange={(e) =>
                            run(
                              () => updateRole({ id: u._id, role: e.target.value as Role }),
                              "Role updated"
                            )
                          }
                        >
                          {ROLES.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </TableCell>
                      <TableCell>
                        {u.role === "Admin" ? (
                          <span className="text-sm text-muted-foreground">All</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {(locations ?? []).map((l) => (
                              <label key={l._id} className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  checked={assigned.includes(l._id)}
                                  onChange={() => toggleLocation(u._id, u.role as Role, assigned, l._id)}
                                />
                                {l.name}
                              </label>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.isActive ? "secondary" : "outline"}>
                          {u.isActive ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {isSelf ? (
                          <span className="text-sm text-muted-foreground">You</span>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              run(
                                () => setActive({ id: u._id, isActive: !u.isActive }),
                                u.isActive ? "User deactivated" : "User activated"
                              )
                            }
                          >
                            {u.isActive ? "Deactivate" : "Activate"}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function UsersPage() {
  return (
    <RoleGuard allowedRoles={["Admin"]}>
      <UsersAdmin />
    </RoleGuard>
  );
}
