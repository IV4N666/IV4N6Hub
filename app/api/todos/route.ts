import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAuth, handleApiError } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set(["PENDING", "COMPLETED"]);
const VALID_PRIORITIES = new Set(["HIGH", "MEDIUM", "LOW"]);
const PRIORITY_RANK: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const LEGACY_META_RE = /\s*<!--PLANNER_META:[\s\S]*?-->\s*/g;

function cleanLegacyDescription(desc?: string | null): string | null {
  if (!desc) return null;
  const cleaned = desc.replace(LEGACY_META_RE, "").trim();
  return cleaned || null;
}

function parseOptionalDate(val: unknown): Date | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const priority = searchParams.get("priority");

    const where: any = {};
    if (status && VALID_STATUSES.has(status)) where.status = status;
    if (priority && VALID_PRIORITIES.has(priority)) where.priority = priority;

    const raw = await db.todoTask.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    });

    // Sort: PENDING first, then HIGH -> MEDIUM -> LOW, then earliest dueDate, then newest
    const todos = raw
      .map((t) => ({ ...t, description: cleanLegacyDescription(t.description) }))
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "PENDING" ? -1 : 1;
        const pa = PRIORITY_RANK[a.priority] ?? 1;
        const pb = PRIORITY_RANK[b.priority] ?? 1;
        if (pa !== pb) return pa - pb;
        if (a.dueDate && b.dueDate) return a.dueDate.getTime() - b.dueDate.getTime();
        if (a.dueDate) return -1;
        if (b.dueDate) return 1;
        return b.createdAt.getTime() - a.createdAt.getTime();
      });

    return NextResponse.json({ success: true, count: todos.length, todos });
  } catch (error) {
    console.error("Error fetching todos:", error);
    return NextResponse.json({ success: false, error: "Failed to load tasks" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title) {
      return NextResponse.json({ success: false, error: "Task title is required" }, { status: 400 });
    }

    const priority = VALID_PRIORITIES.has(body.priority) ? body.priority : "MEDIUM";
    const description =
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim()
        : null;
    const dueDate = parseOptionalDate(body.dueDate);
    if (body.dueDate && dueDate === undefined) {
      return NextResponse.json({ success: false, error: "Invalid due date" }, { status: 400 });
    }

    const todo = await db.todoTask.create({
      data: {
        title,
        description,
        priority,
        status: "PENDING",
        dueDate: dueDate ?? null,
      },
    });

    return NextResponse.json({ success: true, todo });
  } catch (error) {
    console.error("Error creating todo:", error);
    return NextResponse.json({ success: false, error: "Failed to create task" }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Task id is required" }, { status: 400 });
    }

    const data: Record<string, any> = {};
    if (body.title !== undefined) {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title) {
        return NextResponse.json({ success: false, error: "Task title cannot be empty" }, { status: 400 });
      }
      data.title = title;
    }
    if (body.description !== undefined) {
      data.description =
        typeof body.description === "string" && body.description.trim()
          ? body.description.trim()
          : null;
    }
    if (body.status !== undefined) {
      if (!VALID_STATUSES.has(body.status)) {
        return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
      }
      data.status = body.status;
    }
    if (body.priority !== undefined) {
      if (!VALID_PRIORITIES.has(body.priority)) {
        return NextResponse.json({ success: false, error: "Invalid priority" }, { status: 400 });
      }
      data.priority = body.priority;
    }
    if (body.dueDate !== undefined) {
      const parsed = parseOptionalDate(body.dueDate);
      if (parsed === undefined) {
        return NextResponse.json({ success: false, error: "Invalid due date" }, { status: 400 });
      }
      data.dueDate = parsed;
    }

    const updated = await db.todoTask.update({ where: { id }, data });
    return NextResponse.json({
      success: true,
      todo: { ...updated, description: cleanLegacyDescription(updated.description) },
    });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
    }
    console.error("Error updating todo:", error);
    return NextResponse.json({ success: false, error: "Failed to update task" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Task id is required" }, { status: 400 });
    }

    await db.todoTask.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.code === "P2025") {
      return NextResponse.json({ success: false, error: "Task not found" }, { status: 404 });
    }
    console.error("Error deleting todo:", error);
    return NextResponse.json({ success: false, error: "Failed to delete task" }, { status: 500 });
  }
}
