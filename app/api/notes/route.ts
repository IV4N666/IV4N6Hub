import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireAuth, parseSafeLimit, handleApiError } from "@/lib/api-utils";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    const q = searchParams.get("q");
    const limit = parseSafeLimit(searchParams.get("limit"), 200, 500);

    const where: any = {};
    if (category && category !== "ALL") where.category = category;
    if (q && q.trim()) {
      where.OR = [
        { title: { contains: q.trim(), mode: "insensitive" } },
        { content: { contains: q.trim(), mode: "insensitive" } },
      ];
    }

    const notes = await db.note.findMany({
      where,
      orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
      take: limit,
    });

    return NextResponse.json({ success: true, count: notes.length, notes });
  } catch (error) {
    return handleApiError(error, "Failed to load notes");
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const content = typeof body?.content === "string" ? body.content.trim() : "";

    if (!title || !content) {
      return NextResponse.json(
        { success: false, error: "Title and content are required" },
        { status: 400 }
      );
    }

    const note = await db.note.create({
      data: {
        title,
        content,
        category: typeof body.category === "string" && body.category.trim() ? body.category.trim() : "General",
        isPinned: Boolean(body.isPinned),
        color: typeof body.color === "string" && body.color.trim() ? body.color.trim() : "#3b82f6",
      },
    });

    return NextResponse.json({ success: true, note });
  } catch (error) {
    return handleApiError(error, "Failed to create note");
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ success: false, error: "Note ID is required" }, { status: 400 });
    }

    const data: Record<string, any> = {};
    if (body.title !== undefined) {
      const t = typeof body.title === "string" ? body.title.trim() : "";
      if (!t) return NextResponse.json({ success: false, error: "Title cannot be empty" }, { status: 400 });
      data.title = t;
    }
    if (body.content !== undefined) {
      const c = typeof body.content === "string" ? body.content.trim() : "";
      if (!c) return NextResponse.json({ success: false, error: "Content cannot be empty" }, { status: 400 });
      data.content = c;
    }
    if (typeof body.category === "string" && body.category.trim()) data.category = body.category.trim();
    if (typeof body.isPinned === "boolean") data.isPinned = body.isPinned;
    if (typeof body.color === "string" && body.color.trim()) data.color = body.color.trim();

    const updated = await db.note.update({ where: { id }, data });
    return NextResponse.json({ success: true, note: updated });
  } catch (error) {
    return handleApiError(error, "Failed to update note");
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAuth(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ success: false, error: "Note ID is required" }, { status: 400 });
    }

    await db.note.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleApiError(error, "Failed to delete note");
  }
}
