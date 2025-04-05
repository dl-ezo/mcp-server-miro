import { FastMCP, ServerOptions } from 'fastmcp';
import { z } from 'zod';
import dotenv from 'dotenv';
import axios, { AxiosError } from 'axios';

dotenv.config();

const miroApiToken = process.env.MIRO_API_TOKEN;
const miroBoardId = process.env.MIRO_BOARD_ID;
const port = process.env.PORT ? parseInt(process.env.PORT) : 8899;

if (!miroApiToken) {
    console.error('MIRO_API_TOKEN is not defined in the environment variables.');
    process.exit(1);
}

if (!miroBoardId) {
    console.error('MIRO_BOARD_ID is not defined in the environment variables.');
    process.exit(1);
}

const miroClient = axios.create({
    baseURL: 'https://api.miro.com',
    headers: {
        'Authorization': `Bearer ${miroApiToken}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
    }
});

const server = new FastMCP({
    name: 'Miro MCP Server (Explicit)',
    version: '0.2.0',
    onToolCall: (toolName: string, params: Record<string, unknown>) => {
        console.log('\n=== Tool Call Details ===');
        console.log(`Tool Name: ${toolName}`);
        console.log('Parameters:', JSON.stringify(params, null, 2));
        console.log('=====================\n');
    }
} as ServerOptions<undefined>);


// --- Helper Function to Format API Responses/Errors ---
function formatApiResponse(response: unknown): string {
    return JSON.stringify(response, null, 2);
}

function formatApiError(error: unknown): string {
    console.error(`API Call Failed: ${(error as Error).message}`);
    const axiosError = error as AxiosError;
    let errorMessage = `Miro API Request Error: ${(error as Error).message}`;
    if (axiosError.response) {
        console.error(`Status: ${axiosError.response.status}`);
        const responseData = JSON.stringify(axiosError.response.data);
        console.error(`Data: ${responseData}`);
        errorMessage = `Miro API Error (${axiosError.response.status}): ${responseData}`;
    }
     // Throwing the error string so FastMCP can handle it
    throw new Error(errorMessage);
}


// --- Common Schemas for Items ---

const PositionChangeSchema = z.object({
    x: z.number().optional().describe('X-axis coordinate.'),
    y: z.number().optional().describe('Y-axis coordinate.'),
    origin: z.enum(['center']).optional().describe('Origin point for coordinates.'),
    relativeTo: z.enum(['canvas_center', 'parent_top_left']).optional().describe('Coordinate system reference.')
}).describe('Position of the item.');

const GeometrySchema = z.object({
     width: z.number().optional().describe('Width in pixels.'),
     height: z.number().optional().describe('Height in pixels.'),
     rotation: z.number().optional().describe('Rotation angle in degrees.')
 }).describe('Dimensions and rotation.');

const WidthOnlyGeometrySchema = z.object({
    width: z.number().optional().describe('Width in pixels. Height is automatic.'),
    rotation: z.number().optional().describe('Rotation angle in degrees.')
}).describe('Width and rotation (height adjusts automatically).');

const FixedRatioGeometrySchema = z.object({
    width: z.number().optional(),
    height: z.number().optional(),
    rotation: z.number().optional().describe('Rotation angle in degrees.')
}).refine(data => !(data.width && data.height), {
    message: 'Cannot set both width and height for fixed ratio geometry.',
    path: ['height']
}).describe('Dimensions (fixed ratio) and rotation.');

const FixedRatioNoRotationGeometrySchema = z.object({
    width: z.number().optional(),
    height: z.number().optional(),
}).refine(data => !(data.width && data.height), {
    message: 'Cannot set both width and height for fixed ratio geometry.',
    path: ['height']
}).describe('Dimensions (fixed ratio, no rotation).');


// --- Tool Definitions ---

// GET /v2/boards/{board_id} - get_specific_board
server.addTool({
    name: 'get_specific_board',
    description: 'Retrieves information about the current board.',
    parameters: z.object({}), // No parameters needed other than the global board_id
    execute: async () => {
        const url = `/v2/boards/${miroBoardId}`;
        console.log(`Executing get_specific_board: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id} - update_board
server.addTool({
    name: 'update_board',
    description: 'Updates the current board.',
    parameters: z.object({
        name: z.string().min(1).max(60).optional().describe('Name for the board.'),
        description: z.string().min(0).max(300).optional().describe('Description of the board.'),
        policy: z.object({
             permissionsPolicy: z.object({
                collaborationToolsStartAccess: z.enum(['all_editors', 'board_owners_and_coowners']).optional().describe('Defines who can start/stop collaboration tools.'),
                copyAccess: z.enum(['anyone', 'team_members', 'team_editors', 'board_owner']).optional().describe('Defines who can copy the board/content.'),
                sharingAccess: z.enum(['team_members_with_editing_rights', 'owner_and_coowners']).optional().describe('Defines who can change sharing/invite users.')
            }).optional(),
            sharingPolicy: z.object({
                access: z.enum(['private', 'view', 'edit', 'comment']).optional().describe('Defines the public-level access to the board.'),
                 inviteToAccountAndBoardLinkAccess: z.enum(['viewer', 'commenter', 'editor', 'no_access']).optional().describe('Defines the user role when inviting via link.'),
                 organizationAccess: z.enum(['private', 'view', 'comment', 'edit']).optional().describe('Defines the organization-level access.'),
                 teamAccess: z.enum(['private', 'view', 'comment', 'edit']).optional().describe('Defines the team-level access.')
            }).optional()
        }).optional().describe('Board policy settings.'),
    }).passthrough(), // Allow extra fields not strictly defined for flexibility
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}`;
        console.log(`Executing update_board: PATCH ${url}`);
        console.log(`With body: ${JSON.stringify(args)}`);
        try {
            const response = await miroClient.patch(url, args);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});


// GET /v2/boards/{board_id}/items - get_items
server.addTool({
    name: 'get_items',
    description: 'Retrieves a list of items on the current board. Supports filtering by type and pagination.',
    parameters: z.object({
        limit: z.string().optional().describe('Maximum number of results per call (10-50). Default: 10.'),
        type: z.enum(['text', 'shape', 'sticky_note', 'image', 'document', 'card', 'app_card', 'preview', 'frame', 'embed']).optional().describe('Filter items by type.'),
        cursor: z.string().optional().describe('Pagination cursor for the next set of results.'),
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/items`;
        console.log(`Executing get_items: GET ${url}`);
        console.log(`With query params: ${JSON.stringify(args)}`);
        try {
            const response = await miroClient.get(url, { params: args });
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});


// --- Generic Item Modification Endpoints ---

// PATCH /v2/boards/{board_id}/items/{item_id} - update_item_position_or_parent
server.addTool({
    name: 'update_item_position_or_parent',
    description: 'Updates the position or parent of a specific item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the item to update.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/items/${item_id}`;
        console.log(`Executing update_item_position_or_parent: PATCH ${url}`);
        const patchData = {
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const response = await miroClient.patch(url, patchData);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/items/{item_id} - delete_item
server.addTool({
    name: 'delete_item',
    description: 'Deletes a specific item (sticky note, text, shape, card, document, embed, image, app card) from the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the item to delete.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/items/${args.item_id}`;
        console.log(`Executing generic delete_item: DELETE ${url}`);
        try {
            const response = await miroClient.delete(url);
             console.log(`API Call Successful: ${response.status}`);
             // 204 No Content on successful deletion
             return `Item ${args.item_id} deleted successfully (Status: ${response.status}).`;
        } catch (error) {
            return formatApiError(error);
        }
    },
});


// --- Sticky Note Endpoints ---

const StickyNoteDataSchema = z.object({
    content: z.string().optional().describe('The text content of the sticky note.'),
    shape: z.enum(['square', 'rectangle']).optional().default('square').describe('Shape of the sticky note.')
});

const StickyNoteStyleSchema = z.object({
    fillColor: z.enum(['gray', 'light_yellow', 'yellow', 'orange', 'light_green', 'green', 'dark_green', 'cyan', 'light_pink', 'pink', 'violet', 'red', 'light_blue', 'blue', 'dark_blue', 'black']).optional().describe('Background color.'),
    textAlign: z.enum(['left', 'right', 'center']).optional().default('center').describe('Horizontal text alignment.'),
    textAlignVertical: z.enum(['top', 'middle', 'bottom']).optional().default('top').describe('Vertical text alignment.'),
});

// POST /v2/boards/{board_id}/sticky_notes - create_sticky_note_item
server.addTool({
    name: 'create_sticky_note_item',
    description: 'Adds a sticky note item to the current board.',
    parameters: z.object({
        data: StickyNoteDataSchema.describe('Content and shape of the sticky note.'),
        style: StickyNoteStyleSchema.optional().describe('Styling options for the sticky note.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        // Geometry for sticky notes is usually fixed ratio, allow basic overrides
        geometry: z.object({ width: z.number().optional(), height: z.number().optional() }).optional().describe('Initial dimensions (optional, often auto-sized).')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/sticky_notes`;
        console.log(`Executing create_sticky_note_item: POST ${url}`);
         // Miro requires wrapping data/style/position/geometry in the request body
         const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.style && { style: args.style }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
         };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/sticky_notes/{item_id} - get_sticky_note_item
server.addTool({
    name: 'get_sticky_note_item',
    description: 'Retrieves information for a specific sticky note item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the sticky note item.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/sticky_notes/${args.item_id}`;
        console.log(`Executing get_sticky_note_item: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id}/sticky_notes/{item_id} - update_sticky_note_item
server.addTool({
    name: 'update_sticky_note_item',
    description: 'Updates a sticky note item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the sticky note to update.'),
        data: StickyNoteDataSchema.deepPartial().optional().describe('Updated content or shape.'),
        style: StickyNoteStyleSchema.deepPartial().optional().describe('Updated styling.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: z.object({ width: z.number().optional(), height: z.number().optional() }).optional().describe('Updated dimensions.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args; // Extract item_id, rest is body
        const url = `/v2/boards/${miroBoardId}/sticky_notes/${item_id}`;
        console.log(`Executing update_sticky_note_item: PATCH ${url}`);
         // Miro requires wrapping data/style/position/geometry in the request body
         const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.style && { style: requestBody.style }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
         };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
             // Ensure we send an empty object if no actual changes are provided,
             // otherwise Miro might reject the request. Although typically the
             // MCP client wouldn't call with no changes.
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/sticky_notes/{item_id} - delete_sticky_note_item
// Covered by generic delete_item


// --- Text Endpoints ---

const TextDataSchema = z.object({
    content: z.string().describe('The text content.')
});

const TextStyleSchema = z.object({
    fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Background hex color.'),
    fillOpacity: z.number().min(0).max(1).optional().describe('Background opacity (0.0-1.0).'),
    fontFamily: z.enum(['arial', 'abril_fatface', 'bangers', 'eb_garamond', 'georgia', 'graduate', 'gravitas_one', 'fredoka_one', 'nixie_one', 'open_sans', 'permanent_marker', 'pt_sans', 'pt_sans_narrow', 'pt_serif', 'rammetto_one', 'roboto', 'roboto_condensed', 'roboto_slab', 'caveat', 'times_new_roman', 'titan_one', 'lemon_tuesday', 'roboto_mono', 'noto_sans', 'plex_sans', 'plex_serif', 'plex_mono', 'spoof', 'tiempos_text', 'formular']).optional().describe('Font family.'),
    fontSize: z.number().min(1).optional().describe('Font size in dp.'), // Assuming number based on example usage elsewhere
    textAlign: z.enum(['left', 'right', 'center']).optional().default('left').describe('Horizontal text alignment.'), // Default likely left for text
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Text hex color.')
});

// POST /v2/boards/{board_id}/texts - create_text_item
server.addTool({
    name: 'create_text_item',
    description: 'Adds a text item to the current board.',
    parameters: z.object({
        data: TextDataSchema.describe('The text content.'),
        style: TextStyleSchema.optional().describe('Styling options.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: WidthOnlyGeometrySchema.optional().describe('Width and rotation.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/texts`;
        console.log(`Executing create_text_item: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.style && { style: args.style }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/texts/{item_id} - get_text_item
server.addTool({
    name: 'get_text_item',
    description: 'Retrieves information for a specific text item on the current board.',
     parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the text item.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/texts/${args.item_id}`;
        console.log(`Executing get_text_item: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id}/texts/{item_id} - update_text_item
server.addTool({
    name: 'update_text_item',
    description: 'Updates a text item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the text item to update.'),
        data: TextDataSchema.deepPartial().optional().describe('Updated text content.'),
        style: TextStyleSchema.deepPartial().optional().describe('Updated styling.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: WidthOnlyGeometrySchema.optional().describe('Updated width or rotation.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/texts/${item_id}`;
        console.log(`Executing update_text_item: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.style && { style: requestBody.style }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/texts/{item_id} - delete_text_item
// Covered by generic delete_item


// --- Shape Endpoints ---

const ShapeDataSchema = z.object({
    content: z.string().optional().describe('Text content within the shape.'),
    shape: z.enum(['rectangle', 'round_rectangle', 'circle', 'triangle', 'rhombus', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon', 'wedge_round_rectangle_callout', 'star', 'flow_chart_predefined_process', 'cloud', 'cross', 'can', 'right_arrow', 'left_arrow', 'left_right_arrow', 'left_brace', 'right_brace']).optional().default('rectangle').describe('The geometric shape type.')
});

const ShapeStyleSchema = z.object({
    fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Fill hex color.'),
    fillOpacity: z.number().min(0).max(1).optional().describe('Fill opacity (0.0-1.0).'),
    fontFamily: z.enum(['arial', 'abril_fatface', 'bangers', 'eb_garamond', 'georgia', 'graduate', 'gravitas_one', 'fredoka_one', 'nixie_one', 'open_sans', 'permanent_marker', 'pt_sans', 'pt_sans_narrow', 'pt_serif', 'rammetto_one', 'roboto', 'roboto_condensed', 'roboto_slab', 'caveat', 'times_new_roman', 'titan_one', 'lemon_tuesday', 'roboto_mono', 'noto_sans', 'plex_sans', 'plex_serif', 'plex_mono', 'spoof', 'tiempos_text', 'formular']).optional().describe('Font family for text inside.'),
    fontSize: z.number().min(10).max(288).optional().describe('Font size (dp).'), // Assuming number
    borderColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Border hex color.'),
    borderOpacity: z.number().min(0).max(1).optional().describe('Border opacity (0.0-1.0).'),
    borderStyle: z.enum(['normal', 'dotted', 'dashed']).optional().describe('Border line style.'),
    borderWidth: z.number().min(1).max(24).optional().describe('Border thickness (dp).'), // Assuming number
    textAlign: z.enum(['left', 'right', 'center']).optional().default('center').describe('Horizontal text alignment.'),
    textAlignVertical: z.enum(['top', 'middle', 'bottom']).optional().default('middle').describe('Vertical text alignment.'), // Default middle for shapes usually
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Text hex color.')
});

// POST /v2/boards/{board_id}/shapes - create_shape_item
server.addTool({
    name: 'create_shape_item',
    description: 'Adds a shape item to the current board.',
    parameters: z.object({
        data: ShapeDataSchema.describe('Content and shape type.'),
        style: ShapeStyleSchema.optional().describe('Styling options.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: GeometrySchema.optional().describe('Dimensions and rotation.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/shapes`;
        console.log(`Executing create_shape_item: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.style && { style: args.style }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/shapes/{item_id} - get_shape_item
server.addTool({
    name: 'get_shape_item',
    description: 'Retrieves information for a specific shape item on the current board.',
     parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the shape item.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/shapes/${args.item_id}`;
        console.log(`Executing get_shape_item: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id}/shapes/{item_id} - update_shape_item
server.addTool({
    name: 'update_shape_item',
    description: 'Updates a shape item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the shape item to update.'),
        data: ShapeDataSchema.deepPartial().optional().describe('Updated content or shape type.'),
        style: ShapeStyleSchema.deepPartial().optional().describe('Updated styling.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: GeometrySchema.optional().describe('Updated dimensions or rotation.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/shapes/${item_id}`;
        console.log(`Executing update_shape_item: PATCH ${url}`);
         const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.style && { style: requestBody.style }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
         };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/shapes/{item_id} - delete_shape_item
// Covered by generic delete_item

// --- Card Endpoints ---

const CardDataSchema = z.object({
    title: z.string().optional().default('sample card item').describe('Header text for the card.'),
    description: z.string().optional().describe('Description text for the card.'),
    dueDate: z.string().datetime({ offset: true }).optional().describe('Due date in ISO 8601 format (UTC).'),
    assigneeId: z.string().optional().describe('User ID for the assignee.')
});

const CardStyleSchema = z.object({
    cardTheme: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Hex color for the card border. Default: #2d9bf0.')
});

// POST /v2/boards/{board_id}/cards - create_card_item
server.addTool({
    name: 'create_card_item',
    description: 'Adds a card item to the current board.',
    parameters: z.object({
        data: CardDataSchema.describe('Data for the card.'),
        style: CardStyleSchema.optional().describe('Styling for the card.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: GeometrySchema.optional().describe('Dimensions and rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/cards`;
        console.log(`Executing create_card_item: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.style && { style: args.style }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
            ...(args.parent && { parent: args.parent }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/cards/{item_id} - get_card_item
server.addTool({
    name: 'get_card_item',
    description: 'Retrieves information for a specific card item on the current board.',
     parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the card item.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/cards/${args.item_id}`;
        console.log(`Executing get_card_item: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id}/cards/{item_id} - update_card_item
server.addTool({
    name: 'update_card_item',
    description: 'Updates a card item on the current board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the card to update.'),
        data: CardDataSchema.deepPartial().optional().describe('Updated card data.'),
        style: CardStyleSchema.deepPartial().optional().describe('Updated card style.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: GeometrySchema.optional().describe('Updated dimensions or rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/cards/${item_id}`;
        console.log(`Executing update_card_item: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.style && { style: requestBody.style }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/cards/{item_id} - delete_card_item
// Covered by generic delete_item


// --- Connector Endpoints ---

const RelativeOffsetSchema = z.object({
    x: z.string().regex(/^\d{1,3}(\.\d+)?%$/).describe('Relative X position (e.g., "50%").'),
    y: z.string().regex(/^\d{1,3}(\.\d+)?%$/).describe('Relative Y position (e.g., "0%").')
}).describe('Relative position on item (0%-100%).');

const ItemConnectionSchema = z.object({
    id: z.string().describe('Item ID to connect to.'),
    position: RelativeOffsetSchema.optional().describe('Relative attachment point.'),
    snapTo: z.enum(['auto', 'top', 'right', 'bottom', 'left']).optional().describe('Side to snap connection to (overrides position).')
});

const CaptionSchema = z.object({
    content: z.string().max(200).describe('Caption text (supports inline HTML).'),
    position: z.string().regex(/^\d{1,3}(\.\d+)?%$/).optional().describe('Relative position along connector (0%-100%, default 50%).'),
    textAlignVertical: z.enum(['top', 'middle', 'bottom']).optional().describe('Vertical alignment relative to connector.')
});

const ConnectorStyleSchema = z.object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Caption text hex color.'),
    endStrokeCap: z.enum(['none', 'stealth', 'rounded_stealth', 'diamond', 'filled_diamond', 'oval', 'filled_oval', 'arrow', 'triangle', 'filled_triangle', 'erd_one', 'erd_many', 'erd_only_one', 'erd_zero_or_one', 'erd_one_or_many', 'erd_zero_or_many', 'unknown']).optional().describe('Decoration for the end of the connector.'),
    fontSize: z.string().optional().describe('Caption font size (dp).'), // String in spec
    startStrokeCap: z.enum(['none', 'stealth', 'rounded_stealth', 'diamond', 'filled_diamond', 'oval', 'filled_oval', 'arrow', 'triangle', 'filled_triangle', 'erd_one', 'erd_many', 'erd_only_one', 'erd_zero_or_one', 'erd_one_or_many', 'erd_zero_or_many', 'unknown']).optional().describe('Decoration for the start of the connector.'),
    strokeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Connector line hex color.'),
    strokeStyle: z.enum(['normal', 'dotted', 'dashed']).optional().describe('Connector line pattern.'),
    strokeWidth: z.string().optional().describe('Connector line thickness (dp).'), // String in spec
    textOrientation: z.enum(['horizontal', 'aligned']).optional().describe('Caption orientation relative to the line.')
});

// POST /v2/boards/{board_id}/connectors - create_connector
server.addTool({
    name: 'create_connector',
    description: 'Adds a connector between two items on the current board.',
    parameters: z.object({
        startItem: ItemConnectionSchema.describe('The item where the connector starts.'),
        endItem: ItemConnectionSchema.describe('The item where the connector ends.'),
        shape: z.enum(['straight', 'elbowed', 'curved']).optional().default('curved').describe('Path type of the connector line.'),
        captions: z.array(CaptionSchema).max(20).optional().describe('Text captions to display on the connector.'),
        style: ConnectorStyleSchema.optional().describe('Styling options for the connector.')
    }).refine(data => data.startItem.id !== data.endItem.id, {
        message: 'startItem.id must be different from endItem.id',
        path: ['endItem', 'id'], // Report error on endItem.id
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/connectors`;
        console.log(`Executing create_connector: POST ${url}`);
        console.log(`With body: ${JSON.stringify(args)}`);
        try {
            const response = await miroClient.post(url, args);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/connectors - get_connectors
server.addTool({
    name: 'get_connectors',
    description: 'Retrieves a list of connectors for the current board. Supports pagination.',
    parameters: z.object({
        limit: z.string().optional().describe('Maximum number of results per call (10-50). Default: 10.'),
        cursor: z.string().optional().describe('Pagination cursor for the next set of results.'),
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/connectors`;
        console.log(`Executing get_connectors: GET ${url}`);
        console.log(`With query params: ${JSON.stringify(args)}`);
        try {
            const response = await miroClient.get(url, { params: args });
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});


// GET /v2/boards/{board_id}/connectors/{connector_id} - get_connector
server.addTool({
    name: 'get_connector',
    description: 'Retrieves information for a specific connector on the current board.',
     parameters: z.object({
        connector_id: z.string().describe('Unique identifier (ID) of the connector.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/connectors/${args.connector_id}`;
        console.log(`Executing get_connector: GET ${url}`);
        try {
            const response = await miroClient.get(url);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// PATCH /v2/boards/{board_id}/connectors/{connector_id} - update_connector
server.addTool({
    name: 'update_connector',
    description: 'Updates a connector on the current board.',
    parameters: z.object({
        connector_id: z.string().describe('Unique identifier (ID) of the connector to update.'),
        startItem: ItemConnectionSchema.deepPartial().optional().describe('Updated start item connection.'),
        endItem: ItemConnectionSchema.deepPartial().optional().describe('Updated end item connection.'),
        shape: z.enum(['straight', 'elbowed', 'curved']).optional().describe('Updated path type.'),
        captions: z.array(CaptionSchema).max(20).optional().describe('Updated captions.'),
        style: ConnectorStyleSchema.deepPartial().optional().describe('Updated styling.')
    }).passthrough() // Allow potential unknown fields
    .refine(data => !data.startItem?.id || !data.endItem?.id || data.startItem.id !== data.endItem.id, {
        message: 'startItem.id must be different from endItem.id if both are provided',
        path: ['endItem', 'id'],
    }),
    execute: async (args) => {
        const { connector_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/connectors/${connector_id}`;
        console.log(`Executing update_connector: PATCH ${url}`);
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const bodyToSend = Object.keys(requestBody).length > 0 ? requestBody : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/connectors/{connector_id} - delete_connector
server.addTool({
    name: 'delete_connector',
    description: 'Deletes a specific connector from the current board.',
    parameters: z.object({
        connector_id: z.string().describe('Unique identifier (ID) of the connector to delete.')
    }),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/connectors/${args.connector_id}`;
        console.log(`Executing delete_connector: DELETE ${url}`);
        try {
            const response = await miroClient.delete(url);
             console.log(`API Call Successful: ${response.status}`);
             return `Connector ${args.connector_id} deleted successfully (Status: ${response.status}).`;
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// --- Document Endpoints ---

const DocumentUrlDataSchema = z.object({
    url: z.string().url().describe('URL where the document is hosted.'),
    title: z.string().optional().describe('Header text for the document item.')
});

// POST /v2/boards/{board_id}/documents - create_document_item_using_url
server.addTool({
    name: 'create_document_item_using_url',
    description: 'Adds a document item to the board using a URL.',
    parameters: z.object({
        data: DocumentUrlDataSchema.describe('URL and title of the document.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: FixedRatioGeometrySchema.optional().describe('Initial dimensions (fixed ratio) and rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/documents`;
        console.log(`Executing create_document_item_using_url: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
            ...(args.parent && { parent: args.parent }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/documents/{item_id} - get_document_item
// Covered by generic get_specific_item

// PATCH /v2/boards/{board_id}/documents/{item_id} - update_document_item_using_url
server.addTool({
    name: 'update_document_item_using_url',
    description: 'Updates a document item on the board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the document to update.'),
        data: DocumentUrlDataSchema.deepPartial().optional().describe('Updated URL or title.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: FixedRatioGeometrySchema.optional().describe('Updated dimensions or rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/documents/${item_id}`;
        console.log(`Executing update_document_item_using_url: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/documents/{item_id} - delete_document_item
// Covered by generic delete_item

// --- Embed Endpoints ---

const EmbedUrlDataSchema = z.object({
    url: z.string().url().describe('URL of the content to embed (HTTP/HTTPS).'),
    mode: z.enum(['inline', 'modal']).optional().describe('Display mode (inline or modal).'),
    previewUrl: z.string().url().optional().describe('URL for a preview image.')
});

// POST /v2/boards/{board_id}/embeds - create_embed_item
server.addTool({
    name: 'create_embed_item',
    description: 'Adds an embed item (e.g., video, website) to the board.',
    parameters: z.object({
        data: EmbedUrlDataSchema.describe('URL and display options for the embed.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: FixedRatioNoRotationGeometrySchema.optional().describe('Initial dimensions (fixed ratio, no rotation).'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/embeds`;
        console.log(`Executing create_embed_item: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
            ...(args.parent && { parent: args.parent }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/embeds/{item_id} - get_embed_item
// Covered by generic get_specific_item

// PATCH /v2/boards/{board_id}/embeds/{item_id} - update_embed_item
server.addTool({
    name: 'update_embed_item',
    description: 'Updates an embed item on the board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the embed to update.'),
        data: EmbedUrlDataSchema.deepPartial().optional().describe('Updated URL, mode, or preview URL.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: FixedRatioNoRotationGeometrySchema.optional().describe('Updated dimensions.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/embeds/${item_id}`;
        console.log(`Executing update_embed_item: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/embeds/{item_id} - delete_embed_item
// Covered by generic delete_item

// --- Image Endpoints ---

const ImageUrlDataSchema = z.object({
    url: z.string().url().describe('URL of the image.'),
    title: z.string().optional().describe('Header text for the image item.'),
    altText: z.string().optional().describe('Alt text for the image.')
});

// POST /v2/boards/{board_id}/images - create_image_item_using_url
server.addTool({
    name: 'create_image_item_using_url',
    description: 'Adds an image item to the board using a URL.',
    parameters: z.object({
        data: ImageUrlDataSchema.describe('URL, title, and alt text for the image.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: FixedRatioGeometrySchema.optional().describe('Initial dimensions (fixed ratio) and rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/images`;
        console.log(`Executing create_image_item_using_url: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
            ...(args.parent && { parent: args.parent }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/images/{item_id} - get_image_item
// Covered by generic get_specific_item

// PATCH /v2/boards/{board_id}/images/{item_id} - update_image_item_using_url
server.addTool({
    name: 'update_image_item_using_url',
    description: 'Updates an image item on the board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the image to update.'),
        data: ImageUrlDataSchema.deepPartial().optional().describe('Updated URL, title, or alt text.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: FixedRatioGeometrySchema.optional().describe('Updated dimensions or rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/images/${item_id}`;
        console.log(`Executing update_image_item_using_url: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/images/{item_id} - delete_image_item
// Covered by generic delete_item

// --- App Card Endpoints ---

const CustomFieldSchema = z.object({
    value: z.string().optional().describe('Data value of the field.'),
    tooltip: z.string().optional().describe('Tooltip text.'),
    iconUrl: z.string().url().optional().describe('URL for an icon image (HTTPS).'),
    iconShape: z.enum(['round', 'square']).optional().default('round').describe('Shape of the icon.'),
    fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Background hex color of the field.'),
    textColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Text hex color.')
});

const AppCardDataSchema = z.object({
    title: z.string().optional().default('sample app card item').describe('Header text for the app card.'),
    description: z.string().optional().describe('Description text.'),
    fields: z.array(CustomFieldSchema).optional().describe('Array of custom fields displayed on the card.'),
    status: z.enum(['disconnected', 'connected', 'disabled']).optional().default('disconnected').describe('Connection status with the source.')
    // owned is read-only
});

const AppCardStyleSchema = z.object({
    fillColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('Hex color for the app card border. Default: #2d9bf0.')
});

// POST /v2/boards/{board_id}/app_cards - create_app_card_item
server.addTool({
    name: 'create_app_card_item',
    description: 'Adds an app card item to the board.',
    parameters: z.object({
        data: AppCardDataSchema.describe('Data for the app card.'),
        style: AppCardStyleSchema.optional().describe('Styling for the app card.'),
        position: PositionChangeSchema.optional().describe('Position on the board.'),
        geometry: GeometrySchema.optional().describe('Dimensions and rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const url = `/v2/boards/${miroBoardId}/app_cards`;
        console.log(`Executing create_app_card_item: POST ${url}`);
        const requestBody = {
            ...(args.data && { data: args.data }),
            ...(args.style && { style: args.style }),
            ...(args.position && { position: args.position }),
            ...(args.geometry && { geometry: args.geometry }),
            ...(args.parent && { parent: args.parent }),
        };
        console.log(`With body: ${JSON.stringify(requestBody)}`);
        try {
            const response = await miroClient.post(url, requestBody);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// GET /v2/boards/{board_id}/app_cards/{item_id} - get_app_card_item
// Covered by generic get_specific_item

// PATCH /v2/boards/{board_id}/app_cards/{item_id} - update_app_card_item
server.addTool({
    name: 'update_app_card_item',
    description: 'Updates an app card item on the board.',
    parameters: z.object({
        item_id: z.string().describe('Unique identifier (ID) of the app card to update.'),
        data: AppCardDataSchema.deepPartial().optional().describe('Updated app card data.'),
        style: AppCardStyleSchema.deepPartial().optional().describe('Updated app card style.'),
        position: PositionChangeSchema.optional().describe('Updated position.'),
        geometry: GeometrySchema.optional().describe('Updated dimensions or rotation.'),
        parent: z.object({ id: z.string().optional() }).optional().describe('Updated parent frame ID.')
    }).passthrough(),
    execute: async (args) => {
        const { item_id, ...requestBody } = args;
        const url = `/v2/boards/${miroBoardId}/app_cards/${item_id}`;
        console.log(`Executing update_app_card_item: PATCH ${url}`);
        const patchData = {
            ...(requestBody.data && { data: requestBody.data }),
            ...(requestBody.style && { style: requestBody.style }),
            ...(requestBody.position && { position: requestBody.position }),
            ...(requestBody.geometry && { geometry: requestBody.geometry }),
            ...(requestBody.parent && { parent: requestBody.parent }),
        };
        console.log(`With body: ${JSON.stringify(patchData)}`);
        try {
            const bodyToSend = Object.keys(patchData).length > 0 ? patchData : {};
            const response = await miroClient.patch(url, bodyToSend);
            console.log(`API Call Successful: ${response.status}`);
            return formatApiResponse(response.data);
        } catch (error) {
            return formatApiError(error);
        }
    },
});

// DELETE /v2/boards/{board_id}/app_cards/{item_id} - delete_app_card_item
// Covered by generic delete_item


// --- Start the server ---
console.log('Starting Miro MCP Server (Explicit)...');
server.start({
    transportType: 'sse',
    sse: {
        endpoint: '/sse',
        port: port
    }
});

console.log('Miro MCP Server (Explicit) started successfully on port ' + port + '.');
